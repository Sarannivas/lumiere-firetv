import {WebView} from '@amazon-devices/webview';
import * as React from 'react';
import {useCallback, useRef, useState} from 'react';
import {BackHandler, StyleSheet, View} from 'react-native';
import {
  useHideSplashScreenCallback,
  usePreventHideSplashScreen,
} from '@amazon-devices/react-native-kepler';
import {
  SslErrorData,
  WebViewErrorEvent,
  WebViewHttpErrorEvent,
  WebViewNavigationEvent,
} from '@amazon-devices/webview/dist/types/WebViewTypes';
import {KeplerFileSystem as FileSystem} from '@amazon-devices/kepler-file-system';
import {Cue, PlayerHandle, PlayerView, PlayItem, SubOpt, Ui} from './PlayerView';

// Requests the web view cannot make itself: Stremio's link service rejects locally loaded
// pages, and the web view cannot reach plain-http addresses on the home network.
const BRIDGE_OK = /^(https:\/\/link\.stremio\.com\/|http:\/\/(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.|127\.0\.0\.1))/;
const LOG_OK = /^http:\/\/192\.168\.\d+\.\d+:\d+\/log$/;

interface Msg {
  t?: string;
  id?: number;
  url?: string;
  method?: string;
  body?: string;
  line?: string;
  title?: string;
  start?: number;
  cmd?: string;
  delta?: number;
  ui?: Ui;
  cues?: Cue[];
  append?: boolean;
  opt?: SubOpt;
  master?: string;
}

// The interface is the bundled web app in assets/; this shell hosts it and plays video natively.
export const App = () => {
  const webRef = useRef<any>(null);
  const playerRef = useRef<PlayerHandle>(null);
  const [item, setItem] = useState<PlayItem | null>(null);
  const [ui, setUi] = useState<Ui | null>(null);
  const [cues, setCues] = useState<Cue[]>([]);
  const [subOpt, setSubOpt] = useState<SubOpt>({delay: 0, size: 100, pos: 6});
  usePreventHideSplashScreen();
  const hideSplashScreenCallback = useHideSplashScreenCallback();

  const inject = useCallback((js: string) => {
    webRef.current?.injectJavaScript(js + '; true;');
  }, []);
  const toWeb = useCallback(
    (evt: string, data: object = {}) => {
      inject(`window.__player && window.__player(${JSON.stringify(evt)}, ${JSON.stringify(data)})`);
    },
    [inject],
  );
  const closePlayer = useCallback(() => setItem(null), []);

  const onMessage = useCallback(
    (event: {nativeEvent: {data: string}}) => {
      const data = event.nativeEvent.data;
      // The web app sends "exit" when Back is pressed on the Home screen.
      if (data === 'exit') {
        BackHandler.exitApp();
        return;
      }
      let msg: Msg;
      try {
        msg = JSON.parse(data);
      } catch (e) {
        return;
      }
      const url = msg.url || '';
      if (msg.t === 'log' && LOG_OK.test(url)) {
        fetch(url, {method: 'POST', body: String(msg.line)}).catch(() => {});
      } else if (msg.t === 'fetch' && BRIDGE_OK.test(url)) {
        const reply = (ok: boolean, text: string) =>
          inject(`window.__nativeReply(${Number(msg.id)}, ${ok}, ${JSON.stringify(text)})`);
        const init: {method: string; body?: string; headers?: {[k: string]: string}} = {
          method: msg.method === 'POST' ? 'POST' : 'GET',
        };
        if (typeof msg.body === 'string') {
          init.body = msg.body;
          init.headers = {'Content-Type': 'application/json'};
        }
        fetch(url, init)
          .then(r => r.text().then(text => reply(r.ok, r.ok ? text : `HTTP ${r.status}`)))
          .catch(e => reply(false, String(e)));
      } else if (msg.t === 'play' && typeof msg.master === 'string' && msg.master.indexOf('#EXTM3U') === 0) {
        // A playlist made by the web app. The player only opens http and file addresses, so save it first.
        const key = Date.now();
        // A new name each time, so the player never reads a file that is still being replaced.
        const path = '/tmp/play' + (key % 1000) + '.m3u8';
        const title = String(msg.title || '');
        const start = Number(msg.start) || 0;
        FileSystem.writeStringToFile(path, msg.master, 'UTF-8')
          .then(() => setItem({url: 'file://' + path, title, start, key}))
          .catch((e: unknown) => {
            console.error('playlist write failed', String(e));
            toWeb('error', {code: -2, message: 'playlist'});
          });
      } else if (msg.t === 'play' && /^https?:\/\//.test(url)) {
        setItem({url, title: String(msg.title || ''), start: Number(msg.start) || 0, key: Date.now()});
      } else if (msg.t === 'pcmd') {
        playerRef.current?.command(String(msg.cmd), msg.delta);
      } else if (msg.t === 'pui' && msg.ui) {
        setUi(msg.ui);
      } else if (msg.t === 'subs' && Array.isArray(msg.cues)) {
        const add = msg.cues;
        setCues(prev => (msg.append ? prev.concat(add) : add));
      } else if (msg.t === 'subopt' && msg.opt) {
        setSubOpt(msg.opt);
      }
    },
    [inject, toWeb],
  );

  return (
    <View style={styles.container}>
      <WebView
        ref={webRef}
        style={styles.webview}
        allowSystemKeyEvents
        allowsDefaultMediaControl
        domStorageEnabled
        hasTVPreferredFocus
        javaScriptEnabled
        mediaPlaybackRequiresUserAction={false}
        mixedContentMode="compatibility"
        source={{
          uri: 'file:///pkg/assets/index.html',
        }}
        onMessage={onMessage}
        onLoad={(_event: WebViewNavigationEvent) => {
          console.info('Page loading completed...');
          hideSplashScreenCallback();
        }}
        onLoadStart={(_event: WebViewNavigationEvent) => {
          console.info('Page loading started...');
        }}
        onError={({nativeEvent: {code, url, description}}: WebViewErrorEvent) => {
          console.error(`[onError]: (${code}: ${url}) ${description}`);
          hideSplashScreenCallback();
        }}
        onHttpError={({
          nativeEvent: {url, statusCode: code, description, isMainFrame},
        }: WebViewHttpErrorEvent) => {
          console.error(`[onHttpError]: (${code}: ${url}) ${description}`);
          console.error(`[onHttpError]: isMainFrame: ${isMainFrame}`);
        }}
        onSslError={({code, url, description}: SslErrorData) => {
          console.error(`[onSslError]: (${code}: ${url}) ${description}`);
        }}
      />
      {item && (
        <PlayerView key={item.key} ref={playerRef} item={item} ui={ui} cues={cues} subOpt={subOpt} toWeb={toWeb} onClose={closePlayer} />
      )}
    </View>
  );
};

// Styles for layout, which are necessary for proper focus behavior
const styles = StyleSheet.create({
  container: {flex: 1},
  webview: {backgroundColor: '#000000'},
});
