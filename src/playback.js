// ============================================================
// playback.js — Google Docs revision playback page
// Unminified and modularized from playback.js
// ============================================================

(function ($) {
  'use strict';

  // ----------------------------------------------------------------
  // Initialize state
  // ----------------------------------------------------------------
  var match = location.search.match(/docId=(.*)/);
  var docId = match ? match[1] : null;

  var Revisions = [];
  var Extracts = [];
  var PasteEvents = [];

  // Tab switching: `activeTab` null = follow each revision's own tab
  // (original behavior). A fixed tab shows the most recent snapshot of
  // that tab at or before the scrub position. `tabIndices` maps tab
  // name -> sorted revision indices carrying that tab.
  var activeTab = null;
  var tabIndices = {};

  var extracting = false;
  var playpause = null;
  var realtime = false;
  var speedup_factor = 1;
  var PLAY_SPEED = 60;

  var fetchingAhead = false;

  // ----------------------------------------------------------------
  // Populate revisions starting at given index
  // ----------------------------------------------------------------
  var sliderReady = false;

  var populateRevisionsStartingAtIndex = function (index, cb) {
    chrome.runtime.sendMessage({
      msg: 'get-revisions',
      docId: docId,
      offset: index,
      limit: 50
    }, function (response) {
      if (!response) {return;}

      for (var i = 0; i < response.length; i++) {
        Revisions[i + index] = response[i];
      }

      // The slider's max was set from the first page only. Grow it as
      // more revisions load, otherwise playback and paste markers are
      // trapped at the initial page boundary.
      if (sliderReady && Revisions.length > 1) {
        var newMax = Revisions.length - 1;
        if (newMax > $('#revisionSlider').slider('option', 'max')) {
          $('#revisionSlider').slider('option', 'max', newMax);
          if (typeof addPasteMarkers === 'function') {addPasteMarkers();}
        }
      }
      if (sliderReady) {refreshTabButtons();}

      $('#page').removeClass('loading');
      cb(index);
    });
  };

  // ----------------------------------------------------------------
  // Move slider by n steps
  // ----------------------------------------------------------------
  /* eslint-disable-next-line no-unused-vars */
  var _step = function (n) {
    var current = $('#revisionSlider').slider('option', 'value');
    $('#revisionSlider').slider('option', 'value', current + n);
  };

  // ----------------------------------------------------------------
  // Extractors
  // ----------------------------------------------------------------
  var Extracts = [];

  // ----------------------------------------------------------------
  // Record extraction start
  // ----------------------------------------------------------------
  /* eslint-disable-next-line no-unused-vars */
  var _record_for_extraction = function () {
    extracting = true;
  };

  // ----------------------------------------------------------------
  // Load paste events from background
  // ----------------------------------------------------------------
  var loadPasteEvents = function (cb) {
    chrome.runtime.sendMessage({
      msg: 'get-paste-events',
      docId: docId
    }, function (response) {
      PasteEvents = response || [];
      if (cb) {cb();}
    });
  };

  // ----------------------------------------------------------------
  // Add paste markers to the slider
  // ----------------------------------------------------------------
  var addPasteMarkers = function () {
    // Remove existing markers and chip
    $('.paste-marker').remove();
    $('.paste-chip').remove();

    if (PasteEvents.length === 0) {return;}

    var slider = $('#revisionSlider');
    var sliderOffset = slider.offset();
    var sliderWidth = slider.width();
    var maxRevision = Math.max(slider.slider('option', 'max') || 0, 1);

    // Only place markers for revisions loaded so far; re-running this
    // function as the slider's max grows reveals the rest.
    var visiblePastes = PasteEvents.filter(function (paste) {
      var pos = paste.seq === undefined ? 0 : paste.seq;
      return pos <= maxRevision;
    });

    if (visiblePastes.length === 0) {return;}

    visiblePastes.forEach(function (paste) {
      // Use paste.seq directly as the slider position
      var position = (paste.seq / maxRevision) * sliderWidth;
      var marker = $('<div class="paste-marker" title="Possible paste: ' + paste.length + ' characters"></div>')
        .css({
          position: 'absolute',
          left: (sliderOffset.left + position) + 'px',
          top: (sliderOffset.top - 24) + 'px',
          width: '4px',
          height: '16px',
          backgroundColor: '#ff6b35',
          borderRadius: '3px',
          cursor: 'pointer',
          zIndex: 10,
          border: '1px solid #fff',
          boxShadow: '0 1px 3px rgba(0,0,0,0.3)'
        })
        .on('mousedown', function (e) {
          e.preventDefault();
          e.stopPropagation();
          e.stopImmediatePropagation();

          // Stop any ongoing playback first
          clearTimeout(playTimeout);
          playpause = false;
          $('#playpause_button').removeClass('playing');

          // Temporarily disable the slider
          $('#revisionSlider').slider('disable');

          // Set the value and re-enable after a short delay
          setTimeout(function () {
            $('#revisionSlider').slider('option', 'value', paste.seq);
            setTimeout(function () {
              $('#revisionSlider').slider('enable');
            }, 50);
          }, 10);

          return false;
        })
        .on('mouseenter', function (_e) {
          var tooltip = $('<div class="paste-tooltip">Possible paste: ' + paste.length + ' characters</div>');
          tooltip.appendTo('body');

          $(this).mousemove(function (e) {
            tooltip.css({
              left: e.pageX + 10 + 'px',
              top: e.pageY + 10 + 'px'
            });
          });

          $(this).data('tooltip', tooltip);
        })
        .on('mouseleave', function (_e) {
          var tooltip = $(this).data('tooltip');
          if (tooltip) {
            tooltip.remove();
            $(this).removeData('tooltip');
          }
        });

      marker.appendTo($('body'));
    });

    // Add paste count chip to the right of all markers
    if (visiblePastes.length > 0) {
      // Find the rightmost paste marker position
      var rightmostPosition = Math.max.apply(null, visiblePastes.map(function (paste) {
        return (paste.seq / maxRevision) * sliderWidth;
      }));

      var chip = $('<div class="paste-chip">← ' + visiblePastes.length + ' possible paste' + (visiblePastes.length === 1 ? '' : 's') + '</div>')
        .css({
          position: 'absolute',
          left: (sliderOffset.left + rightmostPosition + 15) + 'px',
          top: (sliderOffset.top - 24) + 'px',
          fontSize: '11px',
          color: '#666',
          backgroundColor: 'rgba(255, 255, 255, 0.9)',
          border: '1px solid #ccc',
          borderRadius: '10px',
          padding: '2px 6px',
          whiteSpace: 'nowrap',
          zIndex: 9,
          cursor: 'help'
        })
        .on('mouseenter', function (_e) {
          var tooltip = $('<div class="paste-tooltip narrow">A note about possible pastes:<br><br>• Docs written offline or with voice typing can sometimes generate large insertions that look like pastes<br><br>• revo attempts to exclude internal cut-and-paste events, but may miss some</div>');
          tooltip.appendTo('body');

          $(this).mousemove(function (e) {
            tooltip.css({
              left: e.pageX + 10 + 'px',
              top: e.pageY + 10 + 'px'
            });
          });

          $(this).data('tooltip', tooltip);
        })
        .on('mouseleave', function (_e) {
          var tooltip = $(this).data('tooltip');
          if (tooltip) {
            tooltip.remove();
            $(this).removeData('tooltip');
          }
        });

      chip.appendTo($('body'));
    }
  };

  // ----------------------------------------------------------------
  // Play function
  // ----------------------------------------------------------------
  var playTimeout = null;

  var play = function () {
    var currentRevision = $('#revisionSlider').slider('option', 'value');

    // Fetch ahead if needed
    if (!Revisions[currentRevision + 100] && !fetchingAhead) {
      fetchingAhead = true;
      populateRevisionsStartingAtIndex(currentRevision + 100, function () {
        fetchingAhead = false;
      });
    }

    if (currentRevision < $('#revisionSlider').slider('option', 'max')) {
      if (Revisions[currentRevision + 1]) {
        var timeout = goToSliderVal(currentRevision + 1);
        playTimeout = setTimeout(function () { play(); }, realtime ? (timeout / speedup_factor) : PLAY_SPEED / speedup_factor);
      } else {
        pause();
        $('#page').addClass('loading');
        populateRevisionsStartingAtIndex(currentRevision + 1, function (_index) {
          var timeout = goToSliderVal(currentRevision + 1);
          playTimeout = setTimeout(function () { play(); }, realtime ? (timeout / speedup_factor) : PLAY_SPEED / speedup_factor);
        });
      }
    }

    playpause = true;
    $('#revisionSlider').slider('disable');
  };

  // ----------------------------------------------------------------
  // Pause function
  // ----------------------------------------------------------------
  var pause = function () {
    clearTimeout(playTimeout);
    playpause = false;
    $('#revisionSlider').slider('enable');
  };

  // ----------------------------------------------------------------
  // Key handler
  // ----------------------------------------------------------------
  var playKey = function (e) {
    if (e.keyCode === 32) {
      e.preventDefault();
      $('#playpause_button').click();
    } else if (e.keyCode === 37) {
      e.preventDefault();
      $('#leftstep').click();
    } else if (e.keyCode === 39) {
      e.preventDefault();
      $('#rightstep').click();
    }
  };

  // ----------------------------------------------------------------
  // Get selection HTML
  // ----------------------------------------------------------------
  /* eslint-disable-next-line no-unused-vars */
  var _get_selection = function () {
    var text = window.getSelection();
    if (text.type === 'None') {return;}

    var objRange = text.getRangeAt(0);
    var objClone = objRange.cloneContents();
    var objDiv = document.createElement('div');
    objDiv.appendChild(objClone);
    return objDiv.innerHTML;
  };

  // ----------------------------------------------------------------
  // Set doc content from window
  // ----------------------------------------------------------------
  var setDocContentFromWindow = function () {
    var draggerTopLeftCorner = { left: $('#dragger').offset().left, top: $('#dragger').offset().top };
    var draggerBottomLeftCorner = { left: $('#dragger').offset().left, top: $('#dragger').offset().top + $('#dragger').height() };

    var from = $('.progress p').closestToOffset(draggerTopLeftCorner);
    var to = $('.progress p').closestToOffset(draggerBottomLeftCorner);

    var start = $(from).index();
    var diff = $(to).index() - $(from).index();
    var content = $('.progress p:eq(' + start + ')').add($('.progress p:gt(' + start + ')').filter('p:lt(' + diff + ')')).clone();

    $('#doc .content').html(content);
  };

  // ----------------------------------------------------------------
  // Update extract count
  // ----------------------------------------------------------------
  var updateExtractCount = function () {
    $('#extract_count').text(Extracts.length);
    Extracts.length === 1 ? $('#extract_count_s').hide() : $('#extract_count_s').show();
  };

  // ----------------------------------------------------------------
  // Tab switching (multi-tab documents)
  // ----------------------------------------------------------------
  // Most recent index <= `upto` whose revision carries `tab`, or -1.
  var lastIndexOfTab = function (tab, upto) {
    return lastValueAtMost(tabIndices[tab], upto);
  };

  // Rebuild the tab buttons from the revisions loaded so far.
  var refreshTabButtons = function () {
    // (Re)collect tab -> indices from the loaded revisions.
    tabIndices = {};
    var names = [];
    for (var i = 0; i < Revisions.length; i++) {
      var t = Revisions[i] && Revisions[i].tab;
      if (t !== undefined && t !== null && t !== '') {
        if (!tabIndices[t]) {tabIndices[t] = []; names.push(t);}
        tabIndices[t].push(i);
      }
    }

    $('#tabs .tab-btn').remove();
    var $current = $('<button type="button" class="tab-btn" data-tab="">Current</button>');
    $('#tabs').append($current);
    names.forEach(function (t) {
      var $b = $('<button type="button" class="tab-btn" data-tab="' + t.replace(/"/g, '&quot;') + '">' + t + '</button>');
      $('#tabs').append($b);
    });

    if (activeTab !== null && !tabIndices[activeTab]) {activeTab = null;}
    // Tabs UI is fully hidden: never show the #tabs div.
    $('#tabs').hide();
    markActiveTab();
  };

  // Highlight the selected tab + update the rendered-tab readout.
  var markActiveTab = function () {
    $('#tabs .tab-btn').each(function () {
      $(this).toggleClass('active', ($(this).attr('data-tab') || null) === activeTab);
    });

    var $tabName = $('#tab_name');
    if (activeTab !== null) {
      $tabName.text('rev ' + lastIndexOfTab(activeTab, currentSliderValue()));
      $tabName.toggle($tabName.text() !== 'rev -1');
    } else {
      var cur = Revisions[currentSliderValue()];
      var name = cur && cur.tab ? String(cur.tab) : '';
      $tabName.text(name);
      $tabName.toggle(!!name);
    }
  };

  var currentSliderValue = function () {
    return $('#revisionSlider').slider('option', 'value') || 0;
  };

  // Render the scrub position; when a tab is pinned, show the most
  // recent snapshot of that tab at or before the position.
  var renderAt = function (i) {
    var target = i;
    if (activeTab !== null) {
      var j = lastIndexOfTab(activeTab, i);
      if (j >= 0) {target = j;}
    }
    setDocContent(target);
  };

  // ----------------------------------------------------------------
  // Set doc content at given revision index
  // ----------------------------------------------------------------
  var setDocContent = function (i) {
    if (extracting) {
      var $dragger = $('#dragger');
      var old_left = $dragger.offset().left;
      var old_top = $dragger.offset().top;

      $dragger.appendTo($('body'));
      $dragger.css('left', old_left);
      $dragger.css('top', old_top);

      $('#doc').html(Revisions[i].content);
      $('.progress .window').replaceWith($('.progress .window').html());
      setDocContentFromWindow();
      Extracts.push({ timestamp: Revisions[$('#revisionSlider').slider('option', 'value')].timestamp, content: $('#doc .content').html() });
      updateExtractCount();
    } else {
      $('#doc').html(Revisions[i].content);

      markActiveTab();

      $('#timestamp span').html(new Date(Revisions[i].timestamp).toLocaleString('en-US', {
        weekday: 'short', year: 'numeric', month: 'numeric', day: 'numeric',
        hour: 'numeric', minute: 'numeric', second: 'numeric'
      }));
      $('#stats_link').show();
    }
  };

  // ----------------------------------------------------------------
  // goToSliderVal helper
  // ----------------------------------------------------------------
  var goToSliderVal = function (i) {
    $('#revisionSlider').slider('option', 'value', i);

    if (Revisions[i + 1]) {
      var timeout = Revisions[i + 1].timestamp - Revisions[i].timestamp;
    } else {
      var timeout = PLAY_SPEED;
    }

    return Math.max(timeout, PLAY_SPEED);
  };

  // ----------------------------------------------------------------
  // Initialize playback page
  // ----------------------------------------------------------------
  $(document).ready(function () {
    // Closest to offset helper
    $.fn.closestToOffset = function (offset) {
      var el = null, elOffset, x = offset.left, y = offset.top, distance, dx, dy, minDistance;
      this.each(function () {
        elOffset = $(this).offset();

        if (
          (x >= elOffset.left) && (x <= elOffset.right) &&
          (y >= elOffset.top) && (y <= elOffset.bottom)
        ) {
          el = $(this);
          return false;
        }

        var offsets = [
          [elOffset.left, elOffset.top],
          [elOffset.right, elOffset.top],
          [elOffset.left, elOffset.bottom],
          [elOffset.right, elOffset.bottom]
        ];

        for (var off in offsets) {
          dx = offsets[off][0] - x;
          dy = offsets[off][1] - y;
          distance = Math.sqrt((dx * dx) + (dy * dy));
          if (minDistance === undefined || distance < minDistance) {
            minDistance = distance;
            el = $(this);
          }
        }
      });
      return el;
    };

    // Load revisions starting at index 0
    populateRevisionsStartingAtIndex(0, function (_index) {
      // Initialize revision slider
      sliderReady = true;
      $('#revisionSlider').slider({
        min: 0,
        max: Revisions.length - 1,
        value: 0,
        slide: function (event, ui) {
          if (Revisions[ui.value]) {
            renderAt(ui.value);
          } else {
            $('#page').addClass('loading');
            populateRevisionsStartingAtIndex(ui.value, function (index) {
              renderAt(index);
            });
          }
        },
        // programmatic value changes fire `change`, not `slide`; render on both.
        change: function (event, ui) {
          if (Revisions[ui.value]) { renderAt(ui.value); }
        }
      });

      // Load paste events and add markers
      loadPasteEvents(function () {
        addPasteMarkers();
      });

      // Build the tab bar (first batch loaded before sliderReady was set).
      refreshTabButtons();

      // Start playback
      $('#playpause_button').click();
    });

    // Play / pause (original). Toggle .playing; guard on kill.
    $('#playpause_button').on('click', function () {
      if ($('#progress').hasClass('killed')) {return false;}
      if (playpause) { pause(); $(this).removeClass('playing'); $(this).attr('data-playing', 'false'); }
      else { play(); $(this).addClass('playing'); $(this).attr('data-playing', 'true'); }
      return false;
    });

    // Single-step buttons (original leftstep/rightstep incl. extraction pop).
    $('#leftstep').on('click', function () {
      if (playpause) { return false; }
      var v = $('#revisionSlider').slider('option', 'value');
      goToSliderVal(Math.max(0, v - 1));
      return false;
    });
    $('#rightstep').on('click', function () {
      if (playpause) { return false; }
      var v = $('#revisionSlider').slider('option', 'value');
      goToSliderVal(Math.min($('#revisionSlider').slider('option', 'max'), v + 1));
      return false;
    });

    // Speed control (original speed_control + speedup). Vertical, with
    // light notch ticks; the 1x readout below makes it obvious what it is.
    $('#speed_control').slider({
      min: 0.1, max: 100, step: 0.1, value: speedup_factor,
      orientation: 'vertical',
      slide: function (event, ui) { speedup_factor = ui.value; $('#speedup').text(speedup_factor + 'x'); }
    });
    $('#speedup').text(speedup_factor + 'x');

    // Tab switching: pin the viewer to one tab (or return to "Current").
    $('#tabs').on('click', '.tab-btn', function () {
      activeTab = $(this).attr('data-tab') || null;
      markActiveTab();
      renderAt(currentSliderValue());
    });

    // Realtime playback (original #realtime).
    $('#realtime').on('change', function () { realtime = $(this).is(':checked'); });

    // Keyboard shortcuts
    $('body').on('keydown', function (event) {
      playKey(event);
    });

    // Show stats page
    $('#show_stats').on('click', function () {
      chrome.runtime.sendMessage({ msg: 'stats', docId: docId }, function (_response) {
        // stats page opens in new tab
      });
      return false;
    });

    // Dragger functionality
    $('#doc').on('mouseover', '.window', function () {
      if (!$('#dragger').length) {
        if (playpause) {
          $('#playpause_button').click();
        }
        $('#extract').show();
        $('<div id="dragger">').appendTo('.progress');
        $('#dragger').css('height', $('.window').css('height'));
        $('#dragger').css('width', $('.window').css('width'));
        $('#dragger').css('background-color', 'red');
        $('#dragger').css('cursor', 'move');
        $('#dragger').css('position', 'absolute');
        $('#dragger').css('left', $('.window').offset().left - 25);
        $('#dragger').css('top', $('.window').offset().top - 46);
        $('#dragger').css('opacity', 0.1);
        $('#dragger').draggable({ axis: 'y', drag: function () {
          setDocContentFromWindow();
        }});
        $('#dragger').resizable({ handles: 'n, s', resize: function () {
          setDocContentFromWindow();
        }});
      }
      $('.progress .window').replaceWith($('.progress .window').html());
    });

    // Reposition paste markers on window resize
    $(window).on('resize', function () {
      setTimeout(addPasteMarkers, 100);
    });
  });

  // ----------------------------------------------------------------
  // Export for testing
  // ----------------------------------------------------------------
  window.playback = {
    play: play,
    pause: pause,
    goToSliderVal: goToSliderVal,
    setDocContent: setDocContent,
    updateExtractCount: updateExtractCount,
    renderAt: renderAt,
    refreshTabButtons: refreshTabButtons,
    lastIndexOfTab: lastIndexOfTab
  };

}(jQuery));