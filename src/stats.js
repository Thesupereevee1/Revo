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
  // Render writing sessions table
  // ----------------------------------------------------------------
  function renderWritingSessions(docId) {
    chrome.runtime.sendMessage({ msg: 'get-stats-data', docId: docId }, function (response) {
      if (!response) {return;}

      Sessions = response.sessions;
      AuthorMap = response.authorMap;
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

      // Show/hide timeline graphs
      if (!Timeline) {
        $('#graphs').hide();
      } else {
        $('#graphs').show();
        renderTimelineGraphs(Timeline);
      }
    });
  }

  // ----------------------------------------------------------------
  // Render timeline graphs (Rickshaw)
  // ----------------------------------------------------------------
  function renderTimelineGraphs(timeline) {
    if (!timeline || timeline.length === 0) {return;}

    // Calculate timeline dimensions
    var characterCounts = $.map(timeline, function (o, _i) { return o.character_count; });
    var maxCharCount = getMaxOfArray(characterCounts);
    var timeline_y = Math.floor(maxCharCount / 2);

    var startIndices = $.map(timeline, function (o, _i) { return o.start_i; });
  /* eslint-disable-next-line no-unused-vars */
  var _maxIndex = getMaxOfArray(startIndices);

    var min_t = getMaxOfArray($.map(timeline, function (o, _i) { return o.timestamp; }));
    var max_t = getMinOfArray($.map(timeline, function (o, _i) { return o.timestamp; }));
    // Fix: swapped - should be min then max
    min_t = getMinOfArray($.map(timeline, function (o, _i) { return o.timestamp; }));
    max_t = getMaxOfArray($.map(timeline, function (o, _i) { return o.timestamp; }));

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

    // Activity timeline graph (area + scatterplot)
    var timeline = new Rickshaw.Graph({
      element: document.getElementById("timeline"),
      renderer: 'multi',
      width: 900,
      height: 50,
      dotSize: 2,
      series: [
        {
          name: 'activity',
          data: timelineData,
          color: 'rgba(255, 0, 0, 0.2)',
          renderer: 'scatterplot'
        },
        {
          name: 'document length',
          data: character_countData,
          color: 'rgba(82, 196, 255, 0.207843)',
          renderer: 'area'
        }
      ]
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

    // Positions graph
    var positions = new Rickshaw.Graph({
      element: document.getElementById("positions"),
      renderer: 'scatterplot',
      width: 900,
      height: 350,
      dotSize: 2,
      min: 'auto',
      series: [
        {
          name: 'position in doc',
          data: positionData,
          color: 'rgba(131, 131, 131, 0.2)',
        }
      ]
    });

    positions.render();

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
    getMinOfArray: getMinOfArray
  };

}(jQuery));