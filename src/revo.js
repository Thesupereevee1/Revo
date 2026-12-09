// ============================================================
// revo.js — Content script for Google Docs revision playback
// Unminified and modularized from revo.min.js
// ============================================================

// IIFE to avoid global namespace pollution
(function (root, factory) {
  if (typeof define === 'function' && define.amd) {
    define(['jquery'], factory);
  } else if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('jquery'));
  } else {
    root.revo = factory(jQuery);
  }
}(this, function ($) {
  'use strict';

  // ----------------------------------------------------------------
  // Namespace
  // ----------------------------------------------------------------
  window.revo = window.revo || {};
  var revo = window.revo;

  // ----------------------------------------------------------------
  // State
  // ----------------------------------------------------------------
  revo.token = null;
  revo.email = null;
  revo.revisionCount = null;
  revo.firstMark = [];
  revo.revisionReady = Promise.resolve();

  // ----------------------------------------------------------------
  // Helpers
  // ----------------------------------------------------------------
  function escapeHtml(text) {
    var map = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#039;'
    };
    return text.replace(/[&<>"']/g, function (m) { return map[m]; });
  }

  function formatNumber(num) {
    return ('' + num).replace(/(\d)(?=(\d{3})+(?!\d))/g, '$1,');
  }

  // ----------------------------------------------------------------
  // Public API
  // ----------------------------------------------------------------
  revo.getDocId = function () {
    var match = /\/document\/(?:u\/\d+\/)?d\/([^/]+)/.exec(location.pathname);
    if (match) {return match[1];}
    // Fallback for URLs that omit /d/ in the pathname (e.g. embedded views).
    var meta = document.querySelector && document.querySelector("meta[itemprop='url']");
    var href = meta ? meta.getAttribute('content') : '';
    if (href) {
      match = /\/document\/(?:u\/\d+\/)?d\/([^/]+)/.exec(href);
      if (match) {return match[1];}
    }
    return null;
  };

  revo.getDocTitle = function () {
    return document.title.split(' - ')[0];
  };

  // ----------------------------------------------------------------
  // Shared URL construction for Google Docs revision endpoints.
  // Single source of truth (also used by src/inspect.js); no
  // request logic is duplicated elsewhere. Returns null when the
  // `meta[itemprop=url]` tag is missing or isn't a Google Docs URL.
  // ----------------------------------------------------------------
  revo.getDocsBaseUrl = function () {
    var metaEl = $('meta[itemprop=\'url\']').attr('content');
    if (!metaEl) { return null; }
    var baseMatch = metaEl.match(/^(https:\/\/docs\.google\.com.*?\/document(?:\/u\/\d+)?\/d\/)/);
    return baseMatch ? baseMatch[1] : null;
  };

  /**
   * Build a Google Docs revisions URL.
   * @param {string} kind 'tiles' -> revisions/tiles; anything else -> revisions/load
   * @param {string} docId document id
   * @param {string} token docs session token (from _docs_flag_initialData)
   * @param {number} [start] revisions/load `start` (default 1)
   * @param {number} [end] revisions/load `end` (default 0)
   * @returns {string|null} full URL, or null when no Google Docs base can be found
   */
  revo.buildRevisionsUrl = function (kind, docId, token, start, end) {
    var baseUrl = revo.getDocsBaseUrl();
    if (!baseUrl) { return null; }
    if (kind === 'tiles') {
      return baseUrl + docId + '/revisions/tiles?id=' + docId + '&start=1&showDetailedRevisions=false&token=' + token;
    }
    var from = (start === undefined || start === null) ? 1 : start;
    var to = (end === undefined || end === null) ? 0 : end;
    return baseUrl + docId + '/revisions/load?id=' + docId + '&start=' + from + '&end=' + to + '&token=' + token;
  };

  // Fetch revision count from Google Docs revision tiles endpoint.
  // Preserves original revo.min.js behavior; safely no-ops in non-browser/test envs.
  revo.getRevisionCount = revo.getRevisionCount || function () {
    if (typeof $ !== 'function' || typeof $.ajax !== 'function') {
      /* eslint-disable-next-line no-console */
      console.error('[REVO] getRevisionCount: $.ajax unavailable');
      return;
    }
    var docId = revo.getDocId();
    if (!docId || !revo.token) {
      /* eslint-disable-next-line no-console */
      console.error('[REVO] getRevisionCount: missing docId or token', { docId: docId, hasToken: !!revo.token });
      return;
    }
    var metaEl = $('meta[itemprop=\'url\']').attr('content');
    if (!metaEl) {
      /* eslint-disable-next-line no-console */
      console.error('[REVO] getRevisionCount: meta[itemprop=url] missing');
      return;
    }
    var tilesUrl = revo.buildRevisionsUrl('tiles', docId, revo.token);
    if (!tilesUrl) {
      /* eslint-disable-next-line no-console */
      console.error('[REVO] getRevisionCount: could not match Google Docs base URL', metaEl);
      return;
    }
    $.ajax({
      type: 'get',
      url: tilesUrl,
      headers: { 'x-same-domain': 1 },
      // Google Docs returns anti-hijacking prefix `)]}'\n` before JSON.
      // Request raw text so jQuery does NOT try to JSON.parse it (which
      // would trigger `error` with status 200 / parsererror).
      dataType: 'text',
      success: function (responseText) {
        try {
          var text = String(responseText).replace(/^\)\]\}'\s*/, '');
          var payload = JSON.parse(text);
          var authorMap = {};
          if (payload && payload.userMap) {
            Object.keys(payload.userMap).forEach(function (key) {
              authorMap['' + key] = payload.userMap[key].name;
            });
          }
          var revisionCount = 0;
          if (payload && payload.tileInfo && payload.tileInfo.length > 0) {
            revisionCount = payload.tileInfo[payload.tileInfo.length - 1].end;
          }
          revo.setAuthorMap(authorMap);
          revo.setRevisionCount(revisionCount);
        } catch (e) {
          /* eslint-disable-next-line no-console */
          console.error('[REVO] getRevisionCount: malformed revisions/tiles payload', e, responseText);
        }
      },
      error: function (jqXHR) {
        /* eslint-disable-next-line no-console */
        console.error('[REVO] getRevisionCount: revisions/tiles request failed', jqXHR && jqXHR.status, jqXHR && jqXHR.responseText);
        if (jqXHR && jqXHR.status === 403) {
          revo.disable();
        } else if (jqXHR && jqXHR.status === 500) {
          revo.setRevisionCount(0);
        }
      }
    });
  };

  // Load changelog for current doc and forward to background script for processing.
  revo.getChangelog = revo.getChangelog || async function () {
    if (typeof $ !== 'function' || typeof $.ajax !== 'function') {
      return;
    }
    if (!revo.extensionContextValid()) {
      // The changelog save is delivered to the background via
      // chrome.runtime.sendMessage; with an invalidated context the fetch
      // would succeed but the save would be silently dropped.
      /* eslint-disable-next-line no-console */
      console.warn('[REVO] getChangelog skipped: extension context invalidated - refresh the page to reconnect.');
      return;
    }
    // Wait for revisions/tiles so `end` uses the real revision count
    // instead of 0 (original code had a race here).
    try { await revo.revisionReady; } catch (e) { /* proceed with fallback */ }
    var docId = revo.getDocId();
    if (!docId || !revo.token) {
      return;
    }
    var revisionCount = parseInt(('' + (revo.revisionCount || 0)).replace(/,/g, ''), 10);
    var changelogUrl = revo.buildRevisionsUrl('load', docId, revo.token, 1, revisionCount);
    if (!changelogUrl) {
      /* eslint-disable-next-line no-console */
      console.error('[REVO] getChangelog: could not match Google Docs base URL - skipping revisions/load fetch');
      return;
    }
    $.ajax({
      type: 'get',
      url: changelogUrl,
      headers: { 'x-same-domain': 1 },
      // raw text; Google prefixes `)]}'\n`. We strip it before forwarding.
      dataType: 'text',
      success: function (responseText) {
        revo.safeSendMessage({
          msg: 'changelog',
          docId: docId,
          changelog: String(responseText).replace(/^\)\]\}'\s*/, '')
        });
      },
      error: function (jqXHR) {
        var responseText = jqXHR && jqXHR.responseText ? jqXHR.responseText : '';
        revo.safeSendMessage({
          msg: 'changelog',
          docId: docId,
          changelog: String(responseText).replace(/^\)\]\}'\s*/, '')
        });
      }
    });
  };

  // Disable the REVO button (e.g. 403: no edit permission on this doc).
  // Restores original revo.min.js behavior; safe no-op if markup absent.
  revo.disable = revo.disable || function () {
    if (typeof $ !== 'function') {return;}
    $('#revo')
      .addClass('jfk-button-disabled')
      .attr('data-tooltip', 'revo is only available on docs you have permission to edit')
      .attr('aria-label', 'revo is only available on docs you have permission to edit')
      .attr('disabled', 'disabled')
      .attr('aria-disabled', 'disabled')
      .html('revo unavailable');
  };

  revo.setToken = function (token) {
    if (!revo.token) {
      revo.token = token;
      // Serialize getChangelog after the tiles request: the changelog
      // `end` parameter depends on the revision count fetched here.
      revo.revisionReady = Promise.resolve(revo.getRevisionCount());
    }
  };

  revo.setEmail = function (email) {
    if (!revo.email) {
      revo.email = email;
    }
  };

  revo.setRevisionCount = function (count) {
    revo.revisionCount = formatNumber(count);
    $('#revision-count').text(revo.revisionCount);
  };

  // Chrome content scripts are invalidated when the extension is reloaded/
  // updated/removed while the page stays open. `chrome.runtime` then throws
  // "Extension context invalidated" and `chrome.runtime.getURL` returns
  // `chrome-extension://invalid/...`. Detect and no-op instead of crashing.
  revo.extensionContextValid = function () {
    try {
      if (typeof chrome === 'undefined' || !chrome.runtime) { return false; }
      // Touching `id` throws "Extension context invalidated" once the
      // extension is reloaded/updated/removed while the page is open.
      void chrome.runtime.id;
      // `sendMessage` exists on a live context; tests may stub it.
      return typeof chrome.runtime.sendMessage === 'function';
    } catch (e) {
      return false;
    }
  };

  revo.safeGetURL = function (p) {
    try {
      if (!revo.extensionContextValid()) { return ''; }
      var url = chrome.runtime.getURL(p);
      if (!url || url.indexOf('chrome-extension://invalid') === 0) { return ''; }
      return url;
    } catch (e) {
      return '';
    }
  };

  revo.safeSendMessage = function (message, callback) {
    if (!revo.extensionContextValid()) {
      if (typeof callback === 'function') { callback(undefined); }
      return;
    }
    try {
      if (typeof callback === 'function') {
        chrome.runtime.sendMessage(message, function (response) {
          // Reading chrome.runtime.lastError prevents "Unchecked runtime.lastError".
          var lastError = chrome.runtime.lastError;
          if (lastError) {
            /* eslint-disable-next-line no-console */
            console.error('[REVO] safeSendMessage lastError', message && message.msg, lastError.message || lastError);
            callback(undefined);
            return;
          }
          callback(response);
        });
      } else {
        chrome.runtime.sendMessage(message);
      }
    } catch (e) {
      // If the extension context is invalidated (reload/update/remove while
      // page open), no-op silently; the page must be reloaded to re-attach.
      if (String((e && e.message) || e).indexOf('Extension context invalidated') !== -1) {
        if (typeof callback === 'function') { callback(undefined); }
        return;
      }
      /* eslint-disable-next-line no-console */
      console.error('[REVO] safeSendMessage threw', message && message.msg, e);
      if (typeof callback === 'function') { callback(undefined); }
    }
  };

  revo.setAuthorMap = function (authorMap) {
    revo.safeSendMessage({
      msg: 'set-author-map',
      docId: revo.getDocId(),
      authorMap: authorMap
    });
  };

  // ----------------------------------------------------------------
  // UI Initialization
  // ----------------------------------------------------------------
  $(document).ready(function () {
    // Inject token extractor script. Skip if extension context invalidated
    // (avoids `chrome-extension://invalid/...` -> net::ERR_FAILED).
    var injectedSrc = revo.safeGetURL('injected.js');
    if (injectedSrc && !document.querySelector('script[src$="injected.js"]')) {
      var script = document.createElement('script');
      script.type = 'text/javascript';
      script.src = injectedSrc;
      (document.body || document.documentElement).appendChild(script);
    }

    window.addEventListener('tokenExtracted', function (e) {
      revo.setToken(e.detail.token);
      revo.setEmail(e.detail.email);
    });

    // Create the main REVO button. Always render #revision-count span so
    // setRevisionCount() can update it (original always-rendered span).
    var revisionCountDisplay = '<span style="padding-right: 2px;" id="revision-count">' +
      (revo.revisionCount || '<img src="https://cloud.githubusercontent.com/assets/21294/4969053/0b7748bc-6857-11e4-9985-89b361f919f8.gif"/>') +
      '</span> revs';
    
    var revoBtn = $('<div>')
      .attr({
        role: 'button',
        id: 'revo',
        'class': 'goog-inline-block jfk-button jfk-button-standard docs-titlebar-button',
        'aria-disabled': 'false',
        'aria-pressed': 'false',
        tabindex: '0',
        'data-tooltip': 'Play back this document\'s history',
        'aria-label': 'Play back this document\'s history',
        alt: 'revo: Play back this document\'s history'
      })
      .css('-webkit-user-select', 'none')
      .html('revo (' + revisionCountDisplay + ')');
    
    revoBtn.prependTo($('.docs-titlebar-buttons'));

    // Loading message (shown during changelog processing)
    revoBtn.before('<div id="revo-message" style="display:none;"><span>Processing changelog...</span> ' +
      '<img src="https://cloud.githubusercontent.com/assets/21294/4968082/0933ba06-6832-11e4-9039-f5877fca316b.gif"/></div>');

    // Button click handler. Delegated (original .live) so it survives Google
    // Docs re-rendering the titlebar button.
    $(document).on('click', '#revo', function () {
      if ($(this).attr('disabled') === 'disabled') {return false;}

      // A stale progress overlay is position:fixed full-screen and swallows
      // clicks; never let it block the Revo button again.
      $('#modal-overlay').hide();
      $('#progress').hide();

      // Original sends check-entitlement on click (always-grant build still routes it).
      revo.safeSendMessage({ msg: 'check-entitlement', userEmail: revo.email || '' });

      // Reset kill state so progress can re-show (original removes 'killed').
      $('#progress').removeClass('killed');

      revo.safeSendMessage({
        msg: 'clear-killed',
        docId: revo.getDocId()
      });
      
      if ($('#revo-box:visible').length) {
        $('#revo-box').hide();
      } else {
        revo.safeSendMessage({
          msg: 'get-last-revision',
          docId: revo.getDocId()
        }, function (response) {
          if (response && response.seq > 0) {
            $('#existing-revisions-count').text(formatNumber(parseInt(response.seq, 10)));
            $('#revo-box').show();
          } else {
            // The button always tries the SAVED path first (seq > 0 -> show
            // #revo-box). Reaching here means there is nothing stored to
            // reopen, so we (re)process the changelog. Log WHY we fell back:
            //   - response undefined  -> background didn't answer (extension
            //     context invalidated / service worker not ready / lastError)
            //   - response.error      -> get-last-revision lookup failed in the
            //     background (IndexedDB open/transaction error)
            //   - seq <= 0, no error  -> no revisions stored for this docId yet
            //     (first save) or the stored docId doesn't match this page.
            // There is NO "document too large" size limit: nothing size- or
            // staleness-based reprocessing logic exists. The fallback is simply
            // "nothing stored yet" (or the lookup failed), which is why we now
            // say so instead of silently starting to process.
            var docIdForLog = revo.getDocId();
            if (!response) {
              if (!revo.extensionContextValid()) {
                // Extension was reloaded / updated / removed while this page
                // stayed open: the content script's chrome.runtime is dead.
                // Fetching the changelog now would succeed, but its save
                // message could never reach the background, leaving
                // "Processing changelog..." stuck forever. Tell the user to
                // refresh instead. Stored revisions are safe - they live in
                // IndexedDB under the extension id and survive reloads, so a
                // refresh re-attaches a live content script and the next
                // click reopens the stored data.
                $('#revo-message').show().find('span').text('Revo extension was reloaded - refresh this page to reconnect');
                /* eslint-disable-next-line no-console */
                console.warn('[REVO] Extension context invalidated (extension reloaded while the page stayed open) - get-last-revision could not run and a changelog save would be dropped. Refresh the page to reconnect; stored revisions are kept in IndexedDB and will reopen on the next click.');
                return;
              }
              /* eslint-disable-next-line no-console */
              console.warn('[REVO] No response from get-last-revision (service worker not ready / lastError) - processing changelog for doc ' + docIdForLog);
            } else if (response.error) {
              /* eslint-disable-next-line no-console */
              console.warn('[REVO] get-last-revision failed: ' + response.error + ' - processing changelog for doc ' + docIdForLog);
            } else {
              /* eslint-disable-next-line no-console */
              console.log('[REVO] No stored revisions for doc ' + docIdForLog + ' yet - processing changelog now (first save). The stored copy will be available to replay once this finishes.');
            }
            $('#revo-message').show();
            revo.getChangelog();
          }
        });
      }
      return false;
    });

    // Info panel
    /* eslint-disable-next-line no-unused-vars */
    var revoBox = $('<div>')
      .attr({
        id: 'revo-box',
        'class': 'docs-docos-activitybox docos-enable-new-header',
        'aria-label': 'revo box',
        tabindex: '0'
      })
      .css('display', 'none')
      .html([
        '<div class="docs-docos-activitybox-inner" dir="ltr" style="text-align:left;">',
        '<div class="docos docos-streampane-container docos-enable-docs-header" tabindex="0">',
        '<div class="docos-streampane-content">',
        '<div class="docos-streampane-header">',
        '<div class="docos-new-comment-button jfk-button jfk-button-standard" role="button" revo-action="playback" aria-disabled="false" tabindex="0" style="-webkit-user-select:none;">',
        '<div class="docos-new-comment-icon docos-icon-insert-comment docos-icon"></div>',
        'Play <span id="existing-revisions-count">57</span> stored revisions',
        '</div>',
        '<div class="docos-new-comment-button jfk-button jfk-button-standard" role="button" revo-action="delete" aria-disabled="false" tabindex="0" style="-webkit-user-select:none;">',
        '<div class="docos-new-comment-icon docos-icon-insert-comment docos-icon"></div>',
        'Delete',
        '</div>',
        '<div class="docos-new-comment-button jfk-button jfk-button-standard" role="button" revo-action="rerender" aria-disabled="false" tabindex="0" style="-webkit-user-select:none;">',
        '<div class="docos-new-comment-icon docos-icon-insert-comment docos-icon"></div>',
        'Re-render',
        '</div>',
        '</div>',
        '</div>'
      ].join(''))
      .appendTo('body');

    // Action buttons inside the revo-box
    $('.docos-new-comment-button', '#revo-box').on('click', function () {
      $('#revo-box').hide();
      $('#progress').removeClass('killed');
      revo.safeSendMessage({
        msg: 'clear-killed',
        docId: revo.getDocId()
      });
      
      switch ($(this).attr('revo-action')) {
        case 'rerender':
          $('#revo-message').show();
          revo.getChangelog();
          break;
        case 'playback':
          revo.safeSendMessage({
            msg: 'preview',
            docId: revo.getDocId()
          });
          break;
        case 'delete':
          $('#revo-message').show().find('span').text('Clearing existing revisions...');
          revo.safeSendMessage({
            msg: 'delete',
            docId: revo.getDocId()
          });
          break;
      }
      return false;
    }).on('mouseover', function () {
      $(this).addClass('jfk-button-hover');
    }).on('mouseout', function () {
      $(this).removeClass('jfk-button-hover');
    });

    // Modal overlay
    $('<div id="modal-overlay" style="display:none;">').appendTo('body');

    // Progress modal
    var truncatedDocId = revo.getDocId().slice(0, 10) + '...' + revo.getDocId().slice(-10);

    /* eslint-disable-next-line no-unused-vars */
    var progressModal = $([
      '<div id="progress" style="display:none;">',
      '<div id="modal-box">',
      '<a href="#" id="modal-x"></a>',
      '<h2 id="modal-title">Rendering revo for "' + escapeHtml(revo.getDocTitle()) + '"</h2>',
      '<div id="modal-content" style="height:auto;">',
      '<div id="entitlement-loader" style="margin-top:-20px;line-height:19px;margin-bottom:10px;display:none;">',
      '<img src="https://cloud.githubusercontent.com/assets/21294/4969053/0b7748bc-6857-11e4-9985-89b361f919f8.gif" ',
      'style="position:relative;top:3px;margin-right:5px;"/>Checking account status...</div>',
      '<div class="solicitation" style="margin-top:-20px;line-height:19px;margin-bottom:10px;display:none;">',
      '<span style="font-weight:bold;">Click view to see your replay!</span> ',
      '<input class="sign-in" type="button" value="Click to show view button">',
      '</div>',
      '<div><ol id="upload-files-list">',
      '<li class="upload-file">',
      '<div class="upload-progress-bar"></div>',
      '<div class="upload-file-info">',
      '<div class="filename-col">',
      '<img src="https://cloud.githubusercontent.com/assets/21294/4967993/00bf782e-682d-11e4-93e7-106fcf26f6a0.gif" ',
      'class="sprite sprite_web s_web_page_white_word"> ',
      // Filename row shows the document title (0.01 showed the truncated
      // doc id here — the title is what users recognize); the id stays as
      // a tooltip.
      '<span class="filename" title="' + escapeHtml(truncatedDocId) + '">' + escapeHtml(revo.getDocTitle()) + '</span> ',
      '<span class="size">- <span id="so_far">0</span>/<span id="out_of">0</span> revs</span>',
      '</div>',
      '<div class="dest-col">',
      '<a href="#" class="dest" style="display:none;">Preview</a>',
      '<a id="subscribe_button" href="#" target="_blank" ',
      'style="display:inline-block;text-decoration:none !important;font-size:13px !important;padding:6px 15px !important;',
      'background-color:rgb(220,38,38) !important;color:white !important;border:none !important;border-radius:4px !important;',
      'cursor:pointer !important;line-height:1.5 !important;text-transform:none !important;height:18px;width:92px;margin-top:2px;">Subscribe now</a>',
      '</div>',
      '<div class="status-col"></div>',
      '<div class="time-col">estimating time left</div>',
      '<br class="clear">',
      '</div>',
      '</div>',
      '</div>'
    ].join('')).appendTo('body');

    // Hide subscribe button initially
    $('#subscribe_button').hide();

    // Preview link click handler
    $('a.dest').on('click', function (e) {
      e.preventDefault();
      // Dismiss the modal when the user actually chooses View.
      $('#progress').hide();
      $('#modal-overlay').hide();
      revo.safeSendMessage({
        msg: 'preview',
        docId: revo.getDocId()
      });
    });

    // Success callback — always grants entitlement in this build
    var grantEntitlement = function (_response) {
      window.revoEntitled = true;
      $('#entitlement-loader').hide();
      $('.solicitation').hide();
      $('#must-pay').hide();
      $('#error').hide();
      $('#trial').hide();
      $('#subscribe_button').hide();
      $('a.dest').show();
    };

    // Sign-in button handler
    $('input.sign-in').on('click', function () {
      $('#entitlement-loader').show();
      $('.solicitation').hide();
      revo.safeSendMessage({
        msg: 'sign-in',
        docId: revo.getDocId()
      }, grantEntitlement);
      return false;
    });

    // AUTO-RUN sign-in flow (bind before trigger; original ordering)
    $('input.sign-in').trigger('click');

    // Manual sign-in handlers
    var handleManualSignIn = function (isUntrusted) {
      $('#entitlement-loader').show();
      var email = isUntrusted
        ? $('#manual_email_untrusted').val()
        : $('#manual_email_trusted').html();
      var reason = $('#error-reason').html();
      revo.safeSendMessage({
        msg: 'sign-in-manually',
        manualEmail: email,
        untrusted: isUntrusted,
        errorReason: reason
      }, grantEntitlement);
      $('#must-pay').hide();
    };

    $('#manual_email_untrusted_submit').on('click', function () {
      handleManualSignIn(true);
      return false;
    });
    $('#manual_email_untrusted').on('keypress', function (e) {
      if (e.which === 13) {
        handleManualSignIn(true);
        return false;
      }
    });
    $('#manual_email_trusted_submit').on('click', function () {
      handleManualSignIn(false);
      return false;
    });

    // Close modal
    $('#modal-x').on('click', function (e) {
      e.preventDefault();
      $('.solicitation').hide();
      revo.safeSendMessage({
        msg: 'kill',
        docId: revo.getDocId()
      });
      $('#modal-overlay').hide();
      $('#progress').addClass('killed').hide();
    });
  });

  // ----------------------------------------------------------------
  // Progress rendering (original revo.updateProgress).
  // `#so_far`/`#out_of`, every-50 `firstMark` time estimate into `.time-col`,
  // `.upload-progress-bar` width, `e >= out_of - 1` completion.
  // ----------------------------------------------------------------
  revo.updateProgress = function (soFar, outOf) {
    var e = Number(soFar) || 0;
    var a = Number(outOf) || 0;
    $('#so_far').text(Math.min(e, a));
    $('#out_of').text(a);

    if (e % 50 === 0) {
      var o = revo.firstMark;
      var i = [e, new Date().getTime()];
      if (o.length) {
        var s = ((a - e) / (i[0] - o[0])) * (i[1] - o[1]);
        $('.time-col').text(humanizeMs(s) + ' left');
      } else {
        revo.firstMark = i;
      }
    }

    if (e >= a - 1) {
      $('.upload-file:first').addClass('complete');
      $('.time-col').html('<img src="https://cloud.githubusercontent.com/assets/21294/4967993/00bf782e-682d-11e4-93e7-106fcf26f6a0.gif" class="sprite sprite_web s_web_s_check">');
      $('a.dest').text('View');
    }
    $('.upload-progress-bar').css('width', (a ? (e / a) * 100 : 0) + '%');
  };

  // moment.duration(ms).humanize() fallback (moment.js stub in this build).
  function humanizeMs(ms) {
    if (!isFinite(ms) || ms < 0) {return 'a few seconds';}
    if (ms < 60000) {return ms < 30000 ? 'a few seconds' : 'about a minute';}
    if (typeof moment === 'object' && moment.duration) {return moment.duration(ms).humanize();}
    var mins = Math.round(ms / 60000);
    if (mins < 60) {return mins + ' minute' + (mins === 1 ? '' : 's');}
    var hrs = Math.round(ms / 3600000);
    return hrs + ' hour' + (hrs === 1 ? '' : 's');
  }

  // ----------------------------------------------------------------
  // Runtime message listener
  // ----------------------------------------------------------------
  if (!revo.extensionContextValid() || !chrome.runtime.onMessage) { return revo; }
  try { chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
    switch (message.msg) {
      case 'token':
        revo.setToken(message.token);
        break;
      case 'cleared':
        $('#revo-message').hide().find('span').text('Processing changelog...');
        // Original 0.01 only hides #revo-message here. The completed #progress
        // modal (with its "View" link) stays up until the user clicks View/X.
        // The overlay uses pointer-events:none, so it cannot swallow clicks.
        // First click had no stored revisions at click time; after processing
        // there are. Re-check so #revo-box appears without a second click.
        revo.safeSendMessage({
          msg: 'get-last-revision',
          docId: revo.getDocId()
        }, function (response) {
          if (response && response.seq > 0) {
            $('#existing-revisions-count').text(formatNumber(parseInt(response.seq, 10)));
            $('#revo-box').show();
          }
        });
        break;
      case 'clearing':
        $('#revo-message').show().find('span').text('Clearing existing revisions...');
        break;
      case 'progress':
        if (!$('#progress').hasClass('killed')) {
          $('#progress').show();
          $('#modal-overlay').show();
        }
        revo.updateProgress(message.so_far, message.out_of);
        break;
      default:
        /* eslint-disable-next-line no-console */
        console.log(message);
    }
    sendResponse('ok');
  }); } catch (e) { /* extension context invalidated */ }

  // Return the revo object
  return revo;
}));