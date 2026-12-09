// ============================================================
// stats.js — Document data/stats summary page
// Unminified and modularized from data-getter-stats.js
// ============================================================

(function ($) {
  'use strict';

  // ----------------------------------------------------------------
  // Initialize state
  // ----------------------------------------------------------------
  var Sessions = [];
  var AuthorMap = {};
  var AuthorStats = [];
  var Timeline = null;

  /**
   * Convert milliseconds to human-readable time string (HH:MM:SSs)
   */
  function msToTime(duration) {
  /* eslint-disable-next-line no-unused-vars */
  var _milliseconds = parseInt((duration % 1000) / 100);
    var seconds = parseInt((duration / 1000) % 60);
    var minutes = parseInt((duration / (1000 * 60)) % 60);
    var hours = parseInt((duration / (1000 * 60 * 60)) % 24);

    hours = (hours < 10) ? "0" + hours : hours;
    minutes = (minutes < 10) ? "0" + minutes : minutes;
    seconds = (seconds < 10) ? "0" + seconds : seconds;

    return hours + ":" + minutes + ":" + seconds + 's';
  }

  /**
   * Get maximum value from array
   */
  function getMaxOfArray(numArray) {
    return Math.max.apply(null, numArray);
  }

  /**
   * Get minimum value from array
   */
  function getMinOfArray(numArray) {
    return Math.min.apply(null, numArray);
  }

  // ----------------------------------------------------------------
  // Author contributions — palette, color map, series build, panel
  // ----------------------------------------------------------------

  // Fixed 8-color palette; an author's color is AUTHOR_COLORS[i % 8] where
  // i is the author's position in the received authorStats order (backend:
  // activeTime desc, uid asc). Stable within one load, and identical across
  // the panel swatches and both graphs.
  var AUTHOR_COLORS = [
    '#e6194b', '#3cb44b', '#4363ee', '#f58231',
    '#911eb4', '#42d4f4', '#f032e6', '#8c8c8c'
  ];

  // Gray fallback for timeline points whose uid is missing from authorStats
  // (data drift) — same gray family as the original position series.
  var UNKNOWN_COLOR = 'rgba(131, 131, 131, 0.2)';

  /**
   * Minimal HTML escaping for names/numbers in generated markup.
   */
  function escapeHtml(value) {
    if (value === null || value === undefined) {value = '';}
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * uid -> { name, color } using the received authorStats order as the
   * palette index. Falls back to the raw uid when a name is missing.
   */
  function authorColorMap(authorStats) {
    var map = {};
    (authorStats || []).forEach(function (a, i) {
      if (!a || !a.uid) {return;}
      map[a.uid] = { name: a.name || a.uid, color: AUTHOR_COLORS[i % AUTHOR_COLORS.length] };
    });
    return map;
  }

  /**
   * Split timeline points into per-author scatter series (positions-graph
   * shape: y = start_i * -1) plus a gray "unknown" bucket for points whose
   * uid is not in authorStats. Series follow the authorStats order and
   * include only authors with at least one point.
   */
  function buildAuthorSeries(timeline, authorStats) {
    var colorMap = authorColorMap(authorStats);
    var buckets = {};
    var unknown = [];
    (timeline || []).forEach(function (point) {
      if (!point) {return;}
      var p = { x: point.timestamp, y: point.start_i * -1 };
      if (point.uid && colorMap[point.uid]) {
        if (!buckets[point.uid]) {buckets[point.uid] = [];}
        buckets[point.uid].push(p);
      } else {
        unknown.push(p);
      }
    });
    var series = (authorStats || []).filter(function (a) {
      return a && a.uid && buckets[a.uid] && buckets[a.uid].length > 0;
    }).map(function (a) {
      return { name: a.name || a.uid, color: colorMap[a.uid].color, data: buckets[a.uid] };
    });
    return { series: series, unknown: unknown };
  }

  /**
   * Fill the Author contributions panel and toggle its visibility.
   * Row: swatch+name, revisions, msToTime(activeTime), share % + bar, pastes.
   */
  function renderAuthorContributions(authorStats) {
    var $section = $('#author_contributions_section');
    var $tbody = $('#author_contributions tbody');
    $tbody.empty();

    if (!Array.isArray(authorStats) || authorStats.length === 0) {
      $section.css('display', 'none');
      return;
    }

    var colorMap = authorColorMap(authorStats);
    $.each(authorStats, function (_i, a) {
      if (!a || !a.uid) {return;}
      var info = colorMap[a.uid];
      var sharePct = Math.round((a.timeShare || 0) * 100);
      var $tr = $('<tr>', {
        html: '<td><span class="author-swatch" style="background-color:' + info.color + ';"></span>' +
              escapeHtml(info.name) + '</td> ' +
              '<td>' + escapeHtml(a.revisions || 0) + '</td> ' +
              '<td>' + msToTime(a.activeTime || 0) + '</td> ' +
              '<td>' + sharePct + '% ' +
              '<div class="share-bar"><div style="width:' + sharePct + '%; background-color:' + info.color + ';"></div></div></td> ' +
              '<td>' + escapeHtml(a.pastes || 0) + '</td>'
      });
      $tr.appendTo($tbody);
    });

    $section.css('display', 'block');
  }

  // ----------------------------------------------------------------
  // Render writing sessions table
  // ----------------------------------------------------------------
  function renderWritingSessions(docId) {
    chrome.runtime.sendMessage({ msg: 'get-stats-data', docId: docId }, function (response) {
      if (!response) {return;}

      Sessions = Array.isArray(response.sessions) ? response.sessions : [];
      AuthorMap = response.authorMap || {};
      AuthorStats = Array.isArray(response.authorStats) ? response.authorStats : [];
      Timeline = response.timeline && response.timeline.timeline;

      // Update session count
      $('#writing_session_count').text(Sessions.length);

      // Clear existing rows (except header)
      $('#writing_sessions tbody').empty();

      // Calculate total duration
      var totalDuration = 0;

      $.each(Sessions, function (i, session) {
        var startDate = new Date(session.start_timestamp).toLocaleString('en-US', {
          weekday: 'short', year: 'numeric', month: 'numeric', day: 'numeric',
          hour: 'numeric', minute: 'numeric', second: 'numeric'
        });
        var endDate = new Date(session.end_timestamp).toLocaleString('en-US', {
          hour: 'numeric', minute: 'numeric', second: 'numeric'
        });
        var user = (AuthorMap && AuthorMap[session.uid]) || session.uid;
        var durationStr = msToTime(session.duration);

        var $tr = $('<tr>', {
          html: '<td>' + startDate + ' - ' + endDate + '</td> ' +
                '<td>' + durationStr + '</td> ' +
                '<td>' + user + '</td> ' +
                '<td>' + session.revisions_count + '</td>'
        });
        $tr.appendTo($('#writing_sessions tbody'));

        totalDuration += session.duration;
      });

      // Update total duration
      $('#total_duration').text(msToTime(totalDuration));

      // Author contributions panel (hidden when no authors)
      renderAuthorContributions(AuthorStats);

      // Show/hide timeline graphs
      if (!Timeline) {
        $('#graphs').hide();
      } else {
        $('#graphs').show();
        renderTimelineGraphs(Timeline, AuthorStats);
      }
    });
  }

  // ----------------------------------------------------------------
  // Render timeline graphs (Rickshaw)
  // ----------------------------------------------------------------
  function renderTimelineGraphs(timeline, authorStats) {
    if (!timeline || timeline.length === 0) {return;}

    // Keep a reference to the points array: below, the `timeline` variable
    // is reassigned to the Rickshaw graph object.
    var timelinePoints = timeline.slice();

    // Calculate timeline dimensions
    var characterCounts = $.map(timeline, function (o, _i) { return o.character_count; });
    var maxCharCount = getMaxOfArray(characterCounts);
    var timeline_y = Math.floor(maxCharCount / 2);

    var startIndices = $.map(timeline, function (o, _i) { return o.start_i; });
  /* eslint-disable-next-line no-unused-vars */
  var _maxIndex = getMaxOfArray(startIndices);

    var min_t = getMinOfArray($.map(timeline, function (o, _i) { return o.timestamp; }));
    var max_t = getMaxOfArray($.map(timeline, function (o, _i) { return o.timestamp; }));

    var tick_size_in_seconds = (max_t - min_t) / 6;

    // Format function for axis
    var unit = {
      formatTime: function (d) {
        var str = new Date(d / 1000).toLocaleString('en-US', {
          weekday: 'short', year: 'numeric', month: 'numeric', day: 'numeric'
        });
        return str.replace(':00', '');
      },
      formatter: function (d) { return this.formatTime(d); },
      name: "meme",
      seconds: tick_size_in_seconds
    };

    // Create main timeline graph
    var timelineData = $.map(timeline, function (o, _i) { return { x: o.timestamp, y: timeline_y }; });
    var character_countData = $.map(timeline, function (o, _i) { return { x: o.timestamp, y: o.character_count }; });
    var positionData = $.map(timeline, function (o, _i) { return { x: o.timestamp, y: o.start_i * -1 }; });

    // Author color coding: per-author scatters when author data exists,
    // falling back to the original single red 'activity' series otherwise
    // so the activity dots are never lost.
    var colorMap = authorColorMap(authorStats || []);
    var built = buildAuthorSeries(timeline, authorStats || []);
    var activitySeries = built.series.map(function (s) {
      return {
        name: s.name,
        data: s.data.map(function (p) { return { x: p.x, y: timeline_y }; }),
        color: s.color,
        renderer: 'scatterplot'
      };
    });
    if (activitySeries.length === 0) {
      activitySeries = [{
        name: 'activity',
        data: timelineData,
        color: 'rgba(255, 0, 0, 0.2)',
        renderer: 'scatterplot'
      }];
    }

    // Activity timeline graph (area + scatterplot)
    var timeline = new Rickshaw.Graph({
      element: document.getElementById("timeline"),
      renderer: 'multi',
      width: 900,
      height: 50,
      dotSize: 2,
      series: activitySeries.concat([{
        name: 'document length',
        data: character_countData,
        color: 'rgba(82, 196, 255, 0.207843)',
        renderer: 'area'
      }])
    });

    timeline.render();

    // Hover detail
    /* eslint-disable-next-line no-unused-vars */
    var _detail = new Rickshaw.Graph.HoverDetail({
      graph: timeline,
      xFormatter: function (x) {
        return new Date(x).toLocaleString();
      }
    });

    // Legend
    /* eslint-disable-next-line no-unused-vars */
    var legend = new Rickshaw.Graph.Legend({
      graph: timeline,
      element: document.querySelector('#timeline_legend')
    });

    // X-axis
    var xAxis = new Rickshaw.Graph.Axis.Time({
      graph: timeline,
      ticksTreatment: 'glow',
      timeUnit: unit,
      timeFixture: new Rickshaw.Fixtures.Time.Local()
    });
    xAxis.render();

    // Positions graph — per-author scatter series so the legend names
    // authors; a gray 'unknown' series covers points whose uid is missing
    // from authorStats (drift). Falls back to the original single gray
    // series when no author data exists, so no dots are lost.
    var positionSeries = built.series.map(function (s) {
      return { name: s.name, data: s.data, color: s.color };
    });
    if (positionSeries.length === 0) {
      positionSeries = [{
        name: 'position in doc',
        data: positionData,
        color: UNKNOWN_COLOR
      }];
    } else if (built.unknown.length > 0) {
      positionSeries.push({
        name: 'unknown',
        data: built.unknown,
        color: UNKNOWN_COLOR
      });
    }

    var positions = new Rickshaw.Graph({
      element: document.getElementById("positions"),
      renderer: 'scatterplot',
      width: 900,
      height: 350,
      dotSize: 2,
      min: 'auto',
      series: positionSeries
    });

    positions.render();

    // Positions hover detail: the x label names the author of the nearest
    // timeline point; falls back to a plain date when there is no known
    // author for that point.
    /* eslint-disable-next-line no-unused-vars */
    var _positionsDetail = new Rickshaw.Graph.HoverDetail({
      graph: positions,
      xFormatter: function (x) {
        var nearest = null;
        var best = Infinity;
        $.each(timelinePoints, function (_i, p) {
          var d = Math.abs(p.timestamp - x);
          if (d < best) {best = d; nearest = p;}
        });
        if (nearest && colorMap[nearest.uid]) {
          return '<b>' + escapeHtml(colorMap[nearest.uid].name) +
            '</b> &mdash; doc length ' + escapeHtml(nearest.character_count) +
            ', position ' + escapeHtml(nearest.start_i);
        }
        return new Date(x).toLocaleString();
      }
    });

    // Positions legend
    /* eslint-disable-next-line no-unused-vars */
    var positionsLegend = new Rickshaw.Graph.Legend({
      graph: positions,
      element: document.querySelector('#position_legend')
    });

    // Positions X-axis
    var newXAxis = new Rickshaw.Graph.Axis.Time({
      graph: positions,
      ticksTreatment: 'glow',
      timeUnit: unit,
      timeFixture: new Rickshaw.Fixtures.Time.Local()
    });
    newXAxis.render();
  }

  // ----------------------------------------------------------------
  // Initialize stats page
  // ----------------------------------------------------------------
  $(function () {
    // Get docId from URL query parameter
    var match = location.search.match(/docId=(.*)/);
    var docId = match ? match[1] : null;

    if (docId) {
      renderWritingSessions(docId);
    }
  });

  // Export for testing
  window.stats = {
    renderWritingSessions: renderWritingSessions,
    renderTimelineGraphs: renderTimelineGraphs,
    msToTime: msToTime,
    getMaxOfArray: getMaxOfArray,
    getMinOfArray: getMinOfArray,
    AUTHOR_COLORS: AUTHOR_COLORS,
    authorColorMap: authorColorMap,
    buildAuthorSeries: buildAuthorSeries,
    renderAuthorContributions: renderAuthorContributions
  };

}(jQuery));