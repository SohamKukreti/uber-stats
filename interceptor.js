// Runs in the PAGE context (world: MAIN) to intercept Uber's fetch/XHR API calls.
// Communicates back to the content script via window.postMessage.

(function() {
  if (window.__uberIntercept) return;
  window.__uberIntercept = true;

  // ── Intercept fetch ──────────────────────────────────────
  var _fetch = window.fetch;
  window.fetch = async function(input, init) {
    var res = await _fetch.apply(this, arguments);
    try {
      var url = typeof input === 'string' ? input : (input && input.url) || '';
      var ct = res.headers.get('content-type') || '';
      if (ct.includes('json') || url.includes('/api/') || url.includes('graphql')) {
        var clone = res.clone();
        clone.json().then(function(data) {
          var hdrs = {};
          if (init && init.headers) {
            if (typeof init.headers.forEach === 'function') {
              init.headers.forEach(function(v, k) { hdrs[k] = v; });
            } else if (typeof init.headers === 'object') {
              hdrs = Object.assign({}, init.headers);
            }
          }
          window.postMessage({
            type: '__UBER_API__',
            url: url,
            method: (init && init.method) || 'GET',
            headers: hdrs,
            body: (init && typeof init.body === 'string') ? init.body : null,
            data: data
          }, '*');
        }).catch(function() {});
      }
    } catch (e) {}
    return res;
  };

  // ── Intercept XMLHttpRequest ─────────────────────────────
  var _open = XMLHttpRequest.prototype.open;
  var _send = XMLHttpRequest.prototype.send;
  var _setHeader = XMLHttpRequest.prototype.setRequestHeader;

  XMLHttpRequest.prototype.open = function(method, url) {
    this.__url = url;
    this.__method = method;
    this.__hdrs = {};
    return _open.apply(this, arguments);
  };
  XMLHttpRequest.prototype.setRequestHeader = function(k, v) {
    if (this.__hdrs) this.__hdrs[k] = v;
    return _setHeader.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function(body) {
    var self = this;
    self.addEventListener('load', function() {
      try {
        var ct = self.getResponseHeader('content-type') || '';
        if (ct.includes('json')) {
          var data = JSON.parse(self.responseText);
          window.postMessage({
            type: '__UBER_API__',
            url: self.__url || '',
            method: self.__method || 'GET',
            headers: self.__hdrs || {},
            body: typeof body === 'string' ? body : null,
            data: data
          }, '*');
        }
      } catch (e) {}
    });
    return _send.apply(this, arguments);
  };
})();
