function api(method, url, body) {
  var pin = localStorage.getItem('pin') || '';
  return fetch(url, {
    method: method,
    headers: { 'X-Pin': encodeURIComponent(pin), 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  }).then(function (res) {
    return res.json().then(function (data) {
      if (res.status === 401) {
        var next = prompt('대시보드 PIN을 입력하세요');
        if (next) {
          localStorage.setItem('pin', next);
          return api(method, url, body);
        }
      }
      if (!res.ok) throw new Error(data.error);
      return data;
    });
  });
}
function el(tag, cls, text) {
  var e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
function $(id) { return document.getElementById(id); }
