import * as React from 'react';
import {forwardRef, useImperativeHandle, useMemo, useRef, useState, useEffect} from 'react';
import {ActivityIndicator, Dimensions, StyleSheet, Text, View} from 'react-native';
import {Video} from '@amazon-devices/react-native-w3cmedia';

export interface PlayItem {
  url: string;
  title: string;
  start: number;
  key: number;
}
export interface PlayerHandle {
  command: (cmd: string, value?: number) => void;
}
// What the web app wants drawn over the video. The web app owns all menu logic and
// remote-key handling; this component only draws the current state.
export interface UiCol {
  title: string;
  f: number;
  up: boolean;
  down: boolean;
  items: {label: string; sub: string; on: boolean}[];
}
export interface Ui {
  title: string;
  sub: string;
  desc?: string;
  status: string;
  stats: string;
  buttons: string[];
  bf: number;
  panel: null | {title: string; c: number; cols: UiCol[]};
  prompt: string;
}
// [start seconds, end seconds, text]
export type Cue = [number, number, string];
export interface SubOpt {
  delay: number;
  size: number;
  pos: number;
}
interface Props {
  item: PlayItem;
  ui: Ui | null;
  cues: Cue[];
  subOpt: SubOpt;
  // Sends a player event to the web app: time, playing, waiting, tracks, ended, error, closed.
  toWeb: (evt: string, data?: object) => void;
  onClose: () => void;
}

function fmt(t: number): string {
  if (!isFinite(t) || t < 0) {
    t = 0;
  }
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = Math.floor(t % 60);
  return (h ? h + ':' + (m < 10 ? '0' : '') : '') + m + ':' + (s < 10 ? '0' : '') + s;
}

function audioList(v: any): any[] {
  const l = v && v.audioTracks;
  return (l && (l.audioTracks || l.tracks)) || [];
}

// Full-screen native video player. The stick's web view cannot decode MKV or Dolby audio,
// and cannot reach http addresses on the home network, so video is played here instead.
// Remote keys still arrive in the web app, which forwards them through command().
export const PlayerView = forwardRef<PlayerHandle, Props>(({item, ui, cues, subOpt, toWeb, onClose}, ref) => {
  const video = useRef<any>(null);
  const [pos, setPos] = useState({t: 0, d: 0});
  const [paused, setPaused] = useState(false);
  const [busy, setBusy] = useState(true);
  const [uiVisible, setUiVisible] = useState(true);
  const [pausedLong, setPausedLong] = useState(false);
  const pauseTimer = useRef<any>(null);
  const shown = useRef({t: -1, d: -1});
  const hideTimer = useRef<any>(null);
  const lastSent = useRef(0);
  const seeked = useRef(false);
  const closed = useRef(false);
  const metaAt = useRef(0);
  const progressed = useRef(false);
  const seekTo = useRef(-1);
  const lastT = useRef(-1);
  const seekTimer = useRef<any>(null);
  const {width, height} = Dimensions.get('window');
  const k = width / 1920;
  const styles = useMemo(() => makeStyles(k), [k]);

  const wake = () => {
    setUiVisible(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setUiVisible(false), 4000);
  };
  const finish = (evt: string, data: object = {}) => {
    if (closed.current) {
      return;
    }
    closed.current = true;
    clearTimeout(hideTimer.current);
    if (evt) {
      toWeb(evt, data);
    }
    onClose();
  };
  const sendTime = () => {
    const v = video.current;
    if (v) {
      lastSent.current = Date.now();
      toWeb('time', {t: v.currentTime || 0, d: v.duration || 0});
    }
  };

  useEffect(() => {
    wake();
    toWeb('debug', {m: `player screen ${width}x${height} scale ${k.toFixed(2)}`});
    // A file whose audio the stick cannot output loads (duration known) but never starts.
    // Report that as "stuck" (once) without closing: the web app decides whether to retry through the
    // server's conversion, or to keep waiting (a slow torrent looks the same).
    const watchdog = setInterval(() => {
      if (metaAt.current && !progressed.current && Date.now() - metaAt.current > 20000) {
        clearInterval(watchdog);
        if (!closed.current) {
          toWeb('stuck', {t: 0, d: video.current ? video.current.duration || 0 : 0});
        }
      }
    }, 2000);
    return () => {
      clearTimeout(hideTimer.current);
      clearTimeout(seekTimer.current);
      clearTimeout(pauseTimer.current);
      clearInterval(watchdog);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Any change the web app makes to the menus (opened, focus moved) shows the controls. The next-episode
  // countdown and status text change often and do not.
  const uiKey = ui ? JSON.stringify([ui.bf, ui.panel, ui.buttons]) : '';
  useEffect(() => {
    wake();
    if (ui && ui.panel) {
      setPausedLong(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uiKey]);

  useImperativeHandle(ref, () => ({
    command: (cmd: string, value?: number) => {
      const v = video.current;
      wake();
      if (cmd === 'stop' || cmd === 'halt') {
        const t = v ? v.currentTime || 0 : 0;
        const d = v ? v.duration || 0 : 0;
        try {
          v && v.pause();
        } catch (e) {}
        // "halt" closes without telling the web app, which is about to start another video.
        finish(cmd === 'stop' ? 'closed' : '', {t, d});
        return;
      }
      if (!v) {
        return;
      }
      try {
        if (cmd === 'toggle') {
          if (v.paused) {
            v.play().catch(() => {});
          } else {
            v.pause();
          }
        } else if (cmd === 'play') {
          v.play().catch(() => {});
        } else if (cmd === 'pause') {
          v.pause();
        } else if (cmd === 'seek' && v.duration) {
          // Presses close together add up (3 presses = 30 s) and are sent to the player as one jump,
          // so a converted stream only has to restart once.
          const from = seekTo.current >= 0 ? seekTo.current : v.currentTime || 0;
          const to = Math.max(0, Math.min(v.duration - 1, from + (value || 0)));
          seekTo.current = to;
          setPos({t: to, d: v.duration});
          clearTimeout(seekTimer.current);
          seekTimer.current = setTimeout(() => {
            const w = video.current;
            const target = seekTo.current;
            seekTo.current = -1;
            if (w && target >= 0) {
              try {
                w.currentTime = target;
              } catch (e) {}
            }
          }, 600);
        } else if (cmd === 'rate') {
          v.playbackRate = value || 1;
          toWeb('debug', {m: `rate asked ${value} now ${v.playbackRate}`});
        } else if (cmd === 'audio') {
          const list = audioList(v);
          list.forEach((tr: any, i: number) => {
            tr.enabled = i === value;
          });
          toWeb('debug', {m: `audio asked ${value} of ${list.length}: ` + list.map((tr: any) => (tr.enabled ? '1' : '0')).join('')});
        }
      } catch (e) {
        toWeb('debug', {m: `command ${cmd} failed: ${String(e)}`});
      }
    },
  }));

  const pct = pos.d > 0 ? Math.min(100, (pos.t / pos.d) * 100) : 0;
  const title = (ui && ui.title) || item.title;
  const status = (ui && ui.status) || (busy ? 'Loading…' : '');
  const pinned = !!ui && (ui.bf >= 0 || !!ui.panel);
  const pauseScreen = pausedLong && paused && !(ui && ui.panel);
  const showBar = uiVisible || paused || pinned;
  const ct = pos.t - subOpt.delay;
  let cue = '';
  for (let i = 0; i < cues.length; i++) {
    if (ct >= cues[i][0] && ct < cues[i][1]) {
      cue = cues[i][2];
      break;
    }
  }
  const cueSize = Math.round((44 * k * subOpt.size) / 100);
  // While the control bar is showing, subtitles sit just above it instead of under it.
  const cueBottom = showBar ? Math.round(215 * k) : Math.round((height * subOpt.pos) / 100);
  return (
    <View style={[styles.root, {width, height}]}>
      <Video
        ref={video}
        src={item.url}
        autoplay={true}
        controls={false}
        width={width}
        height={height}
        scalingmode="fit"
        style={{position: 'absolute', left: 0, top: 0, width, height}}
        onLoadedMetadata={() => {
          const v = video.current;
          metaAt.current = Date.now();
          // Converted streams do not know their length yet here; those are moved in onTimeUpdate.
          if (v && item.start > 0 && !seeked.current && v.duration > 0) {
            seeked.current = true;
            try {
              v.currentTime = item.start;
            } catch (e) {}
          }
          try {
            toWeb('tracks', {
              audio: audioList(v).map((tr: any) => ({label: String(tr.label || ''), language: String(tr.language || ''), enabled: !!tr.enabled})),
            });
          } catch (e) {
            toWeb('debug', {m: `tracks failed: ${String(e)}`});
          }
        }}
        onPlaying={() => {
          clearTimeout(pauseTimer.current);
          setPausedLong(false);
          setPaused(false);
          setBusy(false);
          toWeb('playing');
        }}
        onPause={() => {
          setPaused(true);
          // Paused for a while: show what is being watched, like Netflix.
          clearTimeout(pauseTimer.current);
          pauseTimer.current = setTimeout(() => setPausedLong(true), 5000);
        }}
        onSeeked={sendTime}
        onWaiting={() => {
          setBusy(true);
          toWeb('waiting');
        }}
        onTimeUpdate={() => {
          const v = video.current;
          if (!v) {
            return;
          }
          const t = v.currentTime || 0;
          const d = v.duration || 0;
          if (item.start > 0 && !seeked.current && d > 0) {
            // Continue where the viewer stopped, once the stream is ready to be moved.
            seeked.current = true;
            try {
              v.currentTime = Math.min(item.start, d - 5);
            } catch (e) {}
            return;
          }
          // Playing means the time moves forward by itself (a resumed video starts far from 0).
          if (lastT.current >= 0 && t > lastT.current + 0.2 && t - lastT.current < 5) {
            progressed.current = true;
          }
          lastT.current = t;
          if (seekTo.current >= 0) {
            return; // a seek is being collected: keep showing its target
          }
          // Redraw once a second, not on every time update (the stick is slow).
          if (Math.floor(t) !== Math.floor(shown.current.t) || d !== shown.current.d) {
            shown.current = {t, d};
            setPos({t, d});
          }
          if (busy) {
            setBusy(false);
          }
          if (Date.now() - lastSent.current > 2000) {
            sendTime();
          }
        }}
        onEnded={() => finish('ended')}
        onError={() => {
          const e = video.current && video.current.error;
          finish('error', {code: e ? e.code : 0, message: e ? String(e.message || '') : ''});
        }}
      />
      {!!cue && (
        <View style={[styles.cueWrap, {bottom: cueBottom}]}>
          <Text style={[styles.cue, {fontSize: cueSize, lineHeight: Math.round(cueSize * 1.3)}]}>{cue}</Text>
        </View>
      )}
      {!!status && (
        <View style={styles.center}>
          <View style={styles.statusBox}>
            <ActivityIndicator size="large" color="#e3262b" />
            <Text style={styles.busy}>{status}</Text>
            {!!ui && !!ui.stats && <Text style={styles.stats}>{ui.stats}</Text>}
          </View>
        </View>
      )}
      {pauseScreen && (
        <View style={styles.pauseBox}>
          <Text style={styles.pauseSmall}>You're watching</Text>
          <Text style={styles.pauseTitle} numberOfLines={2}>
            {title}
          </Text>
          {!!ui && !!ui.sub && <Text style={styles.pauseSub}>{ui.sub}</Text>}
          {!!ui && !!ui.desc && (
            <Text style={styles.pauseDesc} numberOfLines={5}>
              {ui.desc}
            </Text>
          )}
        </View>
      )}
      {showBar && !pauseScreen && (
        <View style={styles.top}>
          <Text style={styles.title} numberOfLines={1}>
            {title}
          </Text>
          {!!ui && !!ui.sub && (
            <Text style={styles.subtitle} numberOfLines={1}>
              {ui.sub}
            </Text>
          )}
        </View>
      )}
      {!!ui && !!ui.prompt && (
        <View style={styles.prompt}>
          <Text style={styles.promptText}>{ui.prompt}</Text>
        </View>
      )}
      {!!ui && !!ui.panel && (
        <View style={styles.panel}>
          <Text style={styles.panelTitle}>{ui.panel.title}</Text>
          <View style={styles.cols}>
            {ui.panel.cols.map((col, ci) => (
              <View key={ci} style={styles.col}>
                <Text style={styles.colTitle} numberOfLines={1}>
                  {col.title}
                </Text>
                <Text style={styles.more}>{col.up ? '▲' : ' '}</Text>
                {col.items.map((it, i) => {
                  const f = ci === ui.panel!.c && i === col.f;
                  return (
                    <View key={i} style={[styles.pit, f && styles.pitFocus]}>
                      <Text style={[styles.pitLabel, f && styles.dark]} numberOfLines={1}>
                        {(it.on ? '● ' : '') + it.label}
                      </Text>
                      {!!it.sub && (
                        <Text style={[styles.pitSub, f && styles.dark]} numberOfLines={1}>
                          {it.sub}
                        </Text>
                      )}
                    </View>
                  );
                })}
                <Text style={styles.more}>{col.down ? '▼' : ' '}</Text>
              </View>
            ))}
          </View>
        </View>
      )}
      {showBar && (
        <View style={styles.bar}>
          <View style={styles.barRow}>
            <View style={styles.track}>
              <View style={[styles.fill, {width: `${pct}%`}]} />
              <View style={[styles.dot, {left: `${pct}%`}]} />
            </View>
            <Text style={styles.left}>{fmt(Math.max(0, pos.d - pos.t))}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.time}>
              {paused ? '▶  ' : '❚❚  '}
              {fmt(pos.t)} / {fmt(pos.d)}
            </Text>
            <Text style={styles.hint}>OK pause · ◀ ▶ 10 s · ▼ options · Back exit</Text>
          </View>
          {!!ui && (
            <View style={styles.btns}>
              {ui.buttons.map((b, i) => (
                <View key={i} style={[styles.pbtn, i === ui.bf && styles.pbtnFocus]}>
                  <Text style={[styles.pbtnText, i === ui.bf && styles.dark]}>{b}</Text>
                </View>
              ))}
            </View>
          )}
        </View>
      )}
    </View>
  );
});

// Sizes below are written for a 1920-wide screen. The stick reports its screen in its own units
// (960 wide on the Fire TV Stick HD), so every size is scaled to the width it reports.
function makeStyles(k: number): any {
  const out: any = {};
  Object.keys(base).forEach(name => {
    const src: any = (base as any)[name];
    const dst: any = {};
    Object.keys(src).forEach(p => {
      dst[p] = typeof src[p] === 'number' ? Math.round(src[p] * k * 10) / 10 : src[p];
    });
    out[name] = dst;
  });
  return StyleSheet.create(out);
}

const base = {
  root: {position: "absolute", left: 0, top: 0, backgroundColor: "#000000"},
  center: {position: "absolute", left: 0, right: 0, top: 0, bottom: 0, alignItems: "center", justifyContent: "center"},
  statusBox: {backgroundColor: "rgba(0,0,0,0.75)", paddingHorizontal: 50, paddingVertical: 30, borderRadius: 12, alignItems: "center"},
  busy: {color: "#ffffff", fontSize: 30, marginTop: 18},
  stats: {color: "#a3a3a3", fontSize: 22, marginTop: 10},
  top: {position: "absolute", left: 0, right: 0, top: 0, paddingHorizontal: 60, paddingTop: 40, paddingBottom: 50, backgroundColor: "rgba(0,0,0,0.5)"},
  title: {color: "#ffffff", fontSize: 34, fontWeight: "700"},
  subtitle: {color: "#d2d2d2", fontSize: 24, marginTop: 8},
  cueWrap: {position: "absolute", left: 120, right: 120, alignItems: "center"},
  cue: {color: "#ffffff", textAlign: "center", fontWeight: "700", backgroundColor: "rgba(0,0,0,0.6)", paddingHorizontal: 16, paddingVertical: 4},
  pauseBox: {position: "absolute", left: 0, top: 0, bottom: 0, width: 1100, paddingLeft: 120, paddingRight: 80, justifyContent: "center", backgroundColor: "rgba(0,0,0,0.7)"},
  pauseSmall: {color: "#a3a3a3", fontSize: 26},
  pauseTitle: {color: "#ffffff", fontSize: 64, fontWeight: "700", marginTop: 10},
  pauseSub: {color: "#ffffff", fontSize: 32, fontWeight: "700", marginTop: 14},
  pauseDesc: {color: "#d2d2d2", fontSize: 26, lineHeight: 38, marginTop: 20},
  prompt: {position: "absolute", right: 60, bottom: 260, backgroundColor: "#ffffff", paddingHorizontal: 30, paddingVertical: 18, borderRadius: 6},
  promptText: {color: "#000000", fontSize: 26, fontWeight: "700"},
  panel: {position: "absolute", right: 60, bottom: 230, backgroundColor: "rgba(20,20,20,0.97)", borderRadius: 10, paddingHorizontal: 26, paddingVertical: 22},
  panelTitle: {color: "#ffffff", fontSize: 28, fontWeight: "700", marginBottom: 10},
  cols: {flexDirection: "row"},
  col: {width: 380, marginRight: 14},
  colTitle: {color: "#a3a3a3", fontSize: 20, fontWeight: "700"},
  more: {color: "#a3a3a3", fontSize: 14, textAlign: "center", height: 20},
  pit: {paddingHorizontal: 16, paddingVertical: 9, borderRadius: 6, marginBottom: 4, height: 70, justifyContent: "center"},
  pitFocus: {backgroundColor: "#ffffff"},
  pitLabel: {color: "#ffffff", fontSize: 24, fontWeight: "700"},
  pitSub: {color: "#a3a3a3", fontSize: 18},
  dark: {color: "#000000"},
  bar: {position: "absolute", left: 0, right: 0, bottom: 0, paddingHorizontal: 60, paddingTop: 34, paddingBottom: 34, backgroundColor: "rgba(0,0,0,0.65)"},
  barRow: {flexDirection: "row", alignItems: "center"},
  track: {flex: 1, height: 8, backgroundColor: "rgba(255,255,255,0.3)", borderRadius: 4},
  fill: {height: 8, backgroundColor: "#e3262b", borderRadius: 4},
  dot: {position: "absolute", top: -9, width: 26, height: 26, marginLeft: -13, borderRadius: 13, backgroundColor: "#e3262b"},
  left: {color: "#ffffff", fontSize: 24, marginLeft: 28, minWidth: 100, textAlign: "right"},
  row: {flexDirection: "row", justifyContent: "space-between", marginTop: 16},
  time: {color: "#ffffff", fontSize: 22},
  hint: {color: "#a3a3a3", fontSize: 19},
  btns: {flexDirection: "row", marginTop: 18},
  pbtn: {paddingHorizontal: 24, paddingVertical: 10, borderRadius: 6, marginRight: 14},
  pbtnFocus: {backgroundColor: "#ffffff"},
  pbtnText: {color: "#e5e5e5", fontSize: 24, fontWeight: "700"},
};
