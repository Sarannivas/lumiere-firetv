// Tiny static file server with HTTP Range support, for testing the web UI and media files.
// Usage: node serve.js <folder> [port]
var http = require('http'), fs = require('fs'), path = require('path');
var root = path.resolve(process.argv[2] || '.'), port = +process.argv[3] || 8090;
var types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.mp4': 'video/mp4', '.mkv': 'video/x-matroska', '.webm': 'video/webm', '.vtt': 'text/vtt', '.srt': 'text/plain',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' };

http.createServer(function (req, res) {
  var rel = decodeURIComponent(req.url.split('?')[0]);
  // POST /log appends the request body to received.log next to this script (device test reports).
  if (req.method === 'POST' && rel === '/log') {
    var body = '';
    req.on('data', function (d) { if (body.length < 20000) body += d; });
    req.on('end', function () {
      fs.appendFile(path.join(__dirname, 'received.log'), new Date().toISOString() + ' ' + body + '\n', function () { });
      res.writeHead(200, { 'Access-Control-Allow-Origin': '*' }); res.end('ok');
    });
    return;
  }
  if (rel === '/') rel = '/index.html';
  var file = path.join(root, rel);
  if (file.indexOf(root) !== 0) { res.writeHead(403); return res.end(); }
  fs.stat(file, function (err, st) {
    if (err || !st.isFile()) { res.writeHead(404); return res.end('Not found'); }
    var head = { 'Content-Type': types[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-cache' };
    var m = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
    if (m) {
      var start = m[1] ? +m[1] : st.size - +m[2], end = m[1] && m[2] ? +m[2] : st.size - 1;
      if (start >= st.size || end >= st.size || start > end) { res.writeHead(416, { 'Content-Range': 'bytes */' + st.size }); return res.end(); }
      head['Content-Range'] = 'bytes ' + start + '-' + end + '/' + st.size;
      head['Content-Length'] = end - start + 1;
      res.writeHead(206, head);
      return fs.createReadStream(file, { start: start, end: end }).pipe(res);
    }
    head['Content-Length'] = st.size;
    res.writeHead(200, head);
    fs.createReadStream(file).pipe(res);
  });
}).listen(port, function () { console.log('Serving ' + root + ' on http://localhost:' + port); });
