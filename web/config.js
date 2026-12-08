// Personal defaults for this install. The server address can still be changed in Settings.
// 192.168.1.48 is the PC that runs the Stremio app (its streaming server listens on port 11470).
window.STREAMIO_DEFAULT_SERVER = 'http://192.168.1.48:11470';

// Development aids. Leave these off for normal use.
// STREAMIO_TEST_MEDIA: address of tools/serve.js serving testmedia/; also receives test reports.
// STREAMIO_AUTOTEST: play every test file at startup and report which formats work.
// STREAMIO_TEST_PLAY: play this one address at startup through the normal playback path.
window.STREAMIO_TEST_MEDIA = 'http://192.168.1.48:8091/';
window.STREAMIO_AUTOTEST = false;
// Example: "The Kid" (1921, public domain) as a torrent through the PC's streaming server:
// 'http://192.168.1.48:11470/5d640678eae57c72c0d096904fd7d7405ece6653/1'
window.STREAMIO_TEST_PLAY = '';
