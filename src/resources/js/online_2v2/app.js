import { localStorageWrapper } from '../offline_version_js/utils/local_storage_wrapper.js';
import { RoomActivity, activityTransport } from './room_activity.js';
import { CostumeLibrary, loadCostumeSheets } from './costumes.js';
import { CostumeSelector, loadCostumes } from './costume_selector.js';
import { setUpConnectionFeedback } from './connection_feedback.js';
import { formatRoomCode, normalizeRoomCode } from './room_code.js';
import { NetworkDiagnostics } from './diagnostics.js';
import { setUpDiagnosticsUI } from './diagnostics_ui.js';
import {
  CLIENT_VERSION,
  ClientUpdates,
  VERSION_MISMATCH,
  UPDATE_REQUIRED,
  UPDATE_CHECK_FAILED,
} from './client_version.js';
import { normalizeLanguageDirectory } from './page_route.js';
import { loadPlayerNames, savePlayerName } from './preferences.js';
import { translate, translateMessage } from './i18n.js';
import { DOUBLES_CONFIG } from '../offline_2v2/doubles_config.js';
import { settings } from '@pixi/settings';
import { SCALE_MODES } from '@pixi/constants';
import { Renderer, BatchRenderer, autoDetectRenderer } from '@pixi/core';
import { Prepare } from '@pixi/prepare';
import { Container } from '@pixi/display';
import { Loader } from '@pixi/loaders';
import { SpritesheetLoader } from '@pixi/spritesheet';
import { Ticker } from '@pixi/ticker';
import { CanvasRenderer } from '@pixi/canvas-renderer';
import { CanvasSpriteRenderer } from '@pixi/canvas-sprite';
import { CanvasPrepare } from '@pixi/canvas-prepare';
import '@pixi/canvas-display';
import { PikachuVolleyball } from '../offline_2v2/pikavolley.js';
import { ASSETS_PATH } from '../offline_2v2/assets_path.js';
import { OnlineRoom } from './room.js';
import { SignalingStore } from './signaling_store.js';
import { OnlineMatch } from './session.js';
import {
  matchSettings,
  canUpdateLive,
  ROOM_SCHEMA,
  lobbyReady,
  playerName,
  playerNames,
} from './protocol.js';
import { QuickMatch } from './quick_match.js';
import { quickMatchServerURL } from './quick_match_config.js';
import '../../style.css';
import '../offline_version_js/utils/dark_color_scheme.js';
import { RoomReplay } from './replay_room.js';
import { setUpClassicUI } from './classic_ui.js';
import './style.css';

normalizeLanguageDirectory();

const matchmakingURL =
  process.env.NODE_ENV === 'development' &&
  ['localhost', '127.0.0.1'].includes(location.hostname) &&
  window.__PIKA_TEST_MATCH_URL__
    ? window.__PIKA_TEST_MATCH_URL__
    : quickMatchServerURL;
const ko = document.documentElement.lang === 'ko';
const text = translate;
const $ = (id) => document.getElementById(id);
const status = (message, error = false) => {
  $('status').textContent = translateMessage(message);
  $('status').classList.toggle('error', error);
};
const feedback = setUpConnectionFeedback();
const params = new URLSearchParams(location.search);
let costumes, costumeUI;
let classicUI,
  quickMatch,
  roomActivity,
  room,
  session,
  game,
  diagnostics,
  updates,
  versionMessage,
  reloadButton,
  busy = false,
  autoReturnedEpoch = null;
function setUpUpdates() {
  const panel = document.createElement('aside');
  panel.id = 'client-version';
  const build = document.createElement('small');
  build.textContent = text('Build: ', '빌드: ') + CLIENT_VERSION.build;
  build.title = 'Engine: ' + CLIENT_VERSION.engine;
  versionMessage = document.createElement('p');
  versionMessage.setAttribute('role', 'status');
  reloadButton = document.createElement('button');
  reloadButton.type = 'button';
  reloadButton.id = 'reload-client';
  reloadButton.textContent = text('Reload to update', '새로고침하여 업데이트');
  reloadButton.hidden = true;
  panel.append(build, versionMessage, reloadButton);
  $('status').insertAdjacentElement('afterend', panel);
  updates = new ClientUpdates({
    url: new URL('../version.json', location.href),
    changed: (state) => {
      versionMessage.textContent =
        state === 'outdated'
          ? translateMessage(UPDATE_REQUIRED)
          : state === 'unavailable'
          ? translateMessage(UPDATE_CHECK_FAILED)
          : '';
      reloadButton.hidden = state !== 'outdated';
      if (session) update();
    },
  });
  reloadButton.addEventListener('click', () => {
    if (
      room &&
      !room.closed &&
      !window.confirm(
        text(
          'Reloading will leave this room. Continue?',
          '새로고침하면 현재 방에서 나갑니다. 계속하시겠습니까?'
        )
      )
    )
      return;
    run(async () => {
      if (quickMatch?.active) await quickMatch.stop();
      session?.stop();
      if (room && !room.closed) await room.leave();
      const reloadURL = new URL(location.href);
      reloadURL.searchParams.set('client-update', String(Date.now()));
      location.replace(reloadURL.href);
    });
  });
  let lastCheck = 0;
  const refresh = () => {
    if (document.hidden || Date.now() - lastCheck < 60000) return;
    lastCheck = Date.now();
    updates.check();
  };
  document.addEventListener('visibilitychange', refresh);
  window.addEventListener('focus', refresh);
  setInterval(refresh, 5 * 60 * 1000);
  refresh();
}
function settingsFromForm() {
  return matchSettings({
    courtWidth: $('court-width').value,
    serveMode: $('serve-mode').value,
    fps: $('speed').value,
    winningScore: $('winning-score').value,
    practice: $('practice-mode').checked,
    topology: $('topology').value,
    synchronization: $('synchronization').value,
  });
}
function namesFromForm() {
  const names = playerNames(
    $('layout').value === 'pairs'
      ? [$('nickname').value, $('pair-name').value]
      : [$('nickname').value],
    $('layout').value
  );
  names.forEach((name, index) => savePlayerName(index, name));
  return names;
}
function slotsFromForm() {
  return [];
}
function renderPositions() {
  $('pair-name-label').hidden = $('layout').value !== 'pairs';
  $('allow-spectating-setting').hidden = $('layout').value !== 'four';
}
function updateSettingsForm(value) {
  $('court-width').value = value.courtWidth;
  $('serve-mode').value = value.serveMode;
  $('speed').value = value.fps;
  $('winning-score').value = value.winningScore;
  $('practice-mode').checked = !!value.practice;
  $('topology').value = value.topology;
  $('synchronization').value = value.synchronization;
}
function update(error) {
  roomActivity?.sync();
  costumeUI?.update();
  if (quickMatch && matchmakingURL)
    quickMatch.sync().catch((error) => status(error.message, true));
  if (session && session.replay) session.replay.update();
  if (error) status(error.message || String(error), true);
  $('quick-match').disabled =
    busy ||
    updates?.state === 'outdated' ||
    !matchmakingURL ||
    !!(quickMatch && quickMatch.active);
  $('cancel-search').hidden = !quickMatch || !quickMatch.active || !room.closed;
  if (!room || room.closed) {
    $('connect-panel').hidden = false;
    $('room-panel').hidden = true;
    $('host-panel').hidden = true;
    $('local-panel').hidden = true;
    $('game-panel').hidden = true;
    $('create').disabled = busy || updates?.state === 'outdated';
    $('join').disabled = busy || updates?.state === 'outdated';
    if (classicUI) classicUI.update();
    return;
  }
  $('start').disabled =
    busy ||
    updates?.state === 'outdated' ||
    !!room.handoff ||
    !lobbyReady(room.data) ||
    !room.ready() ||
    Object.values(room.data.members).some((member) => !member.connected) ||
    Object.keys(room.data.members).some(
      (id) => id !== room.selfId && !room.connected(id)
    );
  $('leave').disabled = busy || !!room.handoff;
  $('connect-panel').hidden = true;
  $('room-panel').hidden = false;
  $('host-panel').hidden = !room.isHost;
  $('local-panel').hidden = false;
  $('game-panel').hidden = !session.epoch;
  $('room-code').textContent = formatRoomCode(room.id);
  const invite = new URL(location.href);
  invite.search = '';
  invite.searchParams.set('room', room.id);
  $('invite-link').value = invite.toString();
  const data = room.data;
  $('room-visibility').value = data.visibility || 'private';
  $('room-visibility').disabled = busy || !room.isHost;
  $('arrangement').textContent =
    data.layout === 'four'
      ? text(
          'One human per browser · up to four browsers',
          '브라우저당 1명 · 최대 4개 브라우저'
        )
      : text(
          'Two humans per browser · two browsers',
          '브라우저당 2명 · 2개 브라우저'
        );
  const roster = $('roster');
  roster.replaceChildren();
  const pairs = data.layout === 'pairs';
  roster.classList.toggle('paired-roster', pairs);
  const slotControl = (slots) => {
    const container = document.createElement('div');
    container.className = 'slot-choice';
    container.dataset.choice = slots.join(',');
    return container;
  };
  const teams = pairs
    ? [
        [0, 1],
        [2, 3],
      ].map((slots) => {
        const team = document.createElement('li');
        team.className = 'roster-team';
        const players = document.createElement('ul');
        players.className = 'roster-team-players';
        team.append(players, slotControl(slots));
        roster.append(team);
        return players;
      })
    : null;
  for (let slot = 0; slot < 4; slot++) {
    const owner = data.seats[slot];
    const member = owner && data.members[owner];
    const card = document.createElement('li');
    card.className = 'player player-' + slot;
    const title = document.createElement('strong');
    title.textContent =
      'P' +
      (slot + 1) +
      ' · ' +
      (slot < 2 ? text('Left', '왼쪽') : text('Right', '오른쪽'));
    const name = document.createElement('span');
    name.textContent = member
      ? playerName(member, slot) +
        (owner === room.selfId ? text(' (you)', ' (나)') : '')
      : text('Computer / open slot', '컴퓨터 / 빈 자리');
    const connection = document.createElement('small');
    connection.textContent = member
      ? owner === data.hostId
        ? text('Host', '방장')
        : member.connected
        ? text('Connected', '연결됨')
        : text('Connecting…', '연결 중…')
      : text('AI fills this position', 'AI가 이 자리를 담당합니다');
    const icon = document.createElement('img');
    icon.className = 'player-sprite-icon';
    const skin = member?.skins?.[member.slots.indexOf(slot)] || 'classic';
    icon.src = costumes.icon(skin, slot);
    icon.alt = '';
    icon.width = icon.height = 64;
    if (owner === room.selfId && data.status === 'lobby') {
      const change = document.createElement('button');
      change.className = 'costume-avatar';
      change.type = 'button';
      change.setAttribute('aria-label', text('Choose costume', '의상 선택'));
      change.disabled = !!room.handoff;
      change.addEventListener('click', () =>
        costumeUI.open(member.slots.indexOf(slot))
      );
      change.append(icon);
      card.append(change);
    } else card.append(icon);
    card.append(title, name, connection);
    if (pairs) teams[Math.floor(slot / 2)].append(card);
    else {
      card.append(slotControl([slot]));
      roster.append(card);
    }
  }
  const me = data.members[room.selfId];
  $('my-positions').textContent =
    text('You control: ', '조작 선수: ') +
    (me?.spectator
      ? text('Spectator', '관전')
      : me
      ? me.slots.map((slot) => 'P' + (slot + 1)).join(' + ')
      : '—');
  const phase = {
    idle: text('Lobby', '대기실'),
    playing: text('Playing', '경기 중'),
    paused: text('Paused by host', '방장이 일시정지함'),
    finished: text('Match finished', '경기 종료'),
  }[session.phase];
  $('phase').textContent =
    me?.spectator && session.phase === 'playing'
      ? text('Spectating', '관전 중')
      : phase;
  $('pause').disabled = busy || !session.epoch || session.phase === 'finished';
  $('pause').textContent =
    session.phase === 'paused'
      ? text('Resume', '계속')
      : text('Pause', '일시정지');
  $('back-lobby').disabled = busy || !session.epoch;
  if (!room.isHost && data.settings)
    updateSettingsForm(session.epoch ? session.settings : data.settings);
  if (classicUI) classicUI.update();
}
async function returnToLobby() {
  if (!room.isHost || room.closed) return;
  await room.store.update(room.id, { status: 'lobby' });
  update();
}
function setVisibility(value) {
  return run(async () => {
    if (!room.isHost) return;
    await room.store.request('visibility', { value });
    await quickMatch.sync();
  });
}
async function run(action, connecting = false) {
  if (busy) return;
  busy = true;
  const progress = connecting === 'create' ? 'create-request' : 'lookup';
  if (connecting) feedback.connecting(progress, true);
  $('create').disabled = true;
  $('join').disabled = true;
  update();
  try {
    await action();
  } catch (error) {
    status(error.message || String(error), true);
    if (error.message === VERSION_MISMATCH) {
      versionMessage.textContent = translateMessage(VERSION_MISMATCH);
      reloadButton.hidden = false;
    }
  } finally {
    busy = false;
    update();
    if (connecting) feedback.connecting(progress, false);
  }
}
function makeRoom(store) {
  return new OnlineRoom(
    {
      beforeConnect: () => updates.ensureCurrent(),
      skins: (layout) => loadCostumes(layout),
      connecting: (active) => feedback.connecting('room', active),
      creating: (active) => feedback.connecting('create', active),
      beforeHostTransfer: () => quickMatch?.sync(),
      hostTransferred: () =>
        status(text('Host transferred.', '방장을 변경했습니다.')),
      networkReset: () =>
        room.migrating ? session.holdMigration() : session.stop(),
      migrationCapture: () => session.captureMigration(),
      migrationFrame: () => session.frame,
      migrationEpoch: () => session.epoch,
      migrationValid: (state) => session.validMigration(state),
      migrationHold: () => {
        session.holdMigration();
        status(text('Changing host…', '방장을 변경하는 중…'));
      },
      migrationRestore: (state, epoch) =>
        session.restoreMigration(state, epoch),
      migrationDone: () => {
        session.restartInputPacing();
        update();
      },
      change: () => {
        if (session.epoch && room.data.status === 'lobby') session.stop();
        session.refreshRoster();
        update();
      },
      open: (id) => {
        session.peerOpened(id);
        status(
          text(
            'Connected. The host can start the match.',
            '연결되었습니다. 방장이 경기를 시작할 수 있습니다.'
          )
        );
        update();
      },
      extraChannel: (id, channel) => session.replay.channel(id, channel),
      message: (id, message) => {
        if (session.replay && session.replay.message(id, message)) return;
        if (!classicUI || !classicUI.chat.receive(id, message))
          session.message(id, message);
      },
      peerClosed: (id) => {
        if (room.migrating) {
          room.migration.failed(
            new Error('A participant disconnected during host migration.')
          );
          return;
        }
        if (!room.isHost && id === room.data.hostId && room.migration?.lost())
          return;
        session.peerClosed(id);
      },
      admitted: (id) => session.peerOpened(id),
      ended: () => {
        session.stop();
        if (room.migration?.failure) {
          status(
            text(
              'Host migration failed. Rejoin the room.',
              '방장 변경에 실패했습니다. 방에 다시 참가해 주세요.'
            ),
            true
          );
          update();
          return;
        }
        status(
          text(
            'The room closed or you left the room.',
            '방이 닫혔거나 방에서 나왔습니다.'
          )
        );
        update();
      },
      error: (error) => {
        status(error.message || String(error), true);
        if (error.message === VERSION_MISMATCH) {
          versionMessage.textContent = translateMessage(VERSION_MISMATCH);
          reloadButton.hidden = false;
        }
      },
    },
    store
  );
}

async function boot() {
  setUpUpdates();
  const savedNames = loadPlayerNames();
  ['nickname', 'pair-name'].forEach((id, index) => {
    if (savedNames[index] !== null) $(id).value = savedNames[index];
    $(id).addEventListener('input', () => savePlayerName(index, $(id).value));
  });
  Renderer.registerPlugin('prepare', Prepare);
  Renderer.registerPlugin('batch', BatchRenderer);
  CanvasRenderer.registerPlugin('prepare', CanvasPrepare);
  CanvasRenderer.registerPlugin('sprite', CanvasSpriteRenderer);
  Loader.registerPlugin(SpritesheetLoader);
  settings.RESOLUTION = 2;
  settings.SCALE_MODE = SCALE_MODES.NEAREST;
  settings.ROUND_PIXELS = true;
  if (ko)
    for (const [name, file] of Object.entries({
      MARK: 'mark',
      POKEMON: 'pokemon',
      PIKACHU_VOLLEYBALL: 'pikachu_volleyball',
      FIGHT: 'fight',
      WITH_COMPUTER: 'with_computer',
      WITH_FRIEND: 'with_friend',
      GAME_START: 'game_start',
    }))
      ASSETS_PATH.TEXTURES[name] = 'messages/ko/' + file + '.png';
  const renderer = autoDetectRenderer({
    width: DOUBLES_CONFIG.courtWidth * 2,
    height: 304,
    antialias: false,
    backgroundColor: 0,
    forceCanvas: true,
  });
  renderer.view.id = 'game-canvas';
  $('canvas-container').appendChild(renderer.view);
  const stage = new Container(),
    ticker = new Ticker(),
    loader = new Loader();
  loader.add(ASSETS_PATH.SPRITE_SHEET);
  loadCostumeSheets(loader);
  Object.values(ASSETS_PATH.SOUNDS).forEach((url) => loader.add(url));
  await new Promise((resolve, reject) => {
    loader.onError.add((error) => reject(error));
    loader.load(resolve);
  });
  game = new PikachuVolleyball(stage, loader.resources, (width) => {
    renderer.resize(width, 304);
    document.documentElement.style.setProperty(
      '--aspect-ratio',
      String(width / 304)
    );
    document.documentElement.style.setProperty(
      '--inverse-aspect-ratio',
      String(304 / width)
    );
  });
  costumes = new CostumeLibrary(
    game.view.game.playerSprites[0].textures,
    loader.resources
  );
  session = new OnlineMatch(game, ticker, update);
  let store = new SignalingStore();
  if (
    process.env.NODE_ENV === 'development' &&
    window.__PIKA_REQUIRE_TEST_STORE__ &&
    !window.__PIKA_TEST_STORE__
  )
    throw new Error('Local signaling fixture failed; Firebase access blocked.');
  // Browser tests may inject a local signaling store; production builds ignore this hook.
  if (
    process.env.NODE_ENV === 'development' &&
    ['localhost', '127.0.0.1'].includes(location.hostname) &&
    window.__PIKA_TEST_STORE__
  )
    store = window.__PIKA_TEST_STORE__;
  room = makeRoom(store);
  session.attachRoom(room);
  diagnostics = new NetworkDiagnostics(room, session);
  room.diagnostics = diagnostics;
  setUpDiagnosticsUI(room, session, diagnostics);
  diagnostics.start();
  session.replay = new RoomReplay(session, status);
  room.replay = session.replay;
  quickMatch = new QuickMatch({
    room,
    changed: () => update(),
    notify: (state, error) => {
      if (error)
        status(text('Quick Match: ', '빠른 대전: ') + error.message, true);
      else
        status(
          {
            waiting: text(
              'Finding a Quick Match room…',
              '빠른 대전 방을 찾는 중…'
            ),
            hosting: text(
              'Quick Match room open. Waiting for another player; empty positions may use computers.',
              '빠른 대전 방을 열었습니다. 다른 플레이어가 참가하면 빈 자리를 컴퓨터로 채워 시작할 수 있습니다.'
            ),
            joined: text(
              'Quick Match found. Connecting to the host…',
              '빠른 대전을 찾았습니다. 방장에게 연결 중…'
            ),
          }[state]
        );
    },
    request: async (body) => {
      if (!matchmakingURL)
        throw new Error(
          text(
            'Configure quick_match_config.js first.',
            '먼저 quick_match_config.js를 설정하세요.'
          )
        );
      const activityRevision =
        body.action === 'publish'
          ? roomActivity?.publicationRevision(body)
          : undefined;
      const token = await store.token();
      const response = await fetch(
        matchmakingURL.replace(/\/$/, '') + '/v2/match',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer ' + token,
          },
          body: JSON.stringify({
            ...body,
            ...(activityRevision === undefined ? {} : { activityRevision }),
          }),
          signal: AbortSignal.timeout(10000),
        }
      );
      const data = await response.json();
      if (!response.ok)
        throw new Error(data.error || 'Quick Match request failed.');
      if (body.action === 'publish')
        roomActivity?.published(body, data, activityRevision);
      return data;
    },
  });
  if (matchmakingURL) {
    const activityText = {
      en: {
        unavailable: 'Unavailable',
        approximate: 'Approximate counts · Updates every 60 seconds',
      },
      ko: {
        unavailable: '확인 불가',
        approximate: '대략적인 방 수 · 60초마다 갱신',
      },
      zh: {
        unavailable: '暫時無法取得',
        approximate: '概略房間數 · 每60秒更新',
      },
    }[document.documentElement.lang] || {
      unavailable: 'Unavailable',
      approximate: 'Approximate counts · Updates every 60 seconds',
    };
    roomActivity = new RoomActivity({
      room,
      ...activityTransport(matchmakingURL, () => store.token()),
      changed: (counts) => {
        for (const [id, key] of [
          ['active-room-count', 'active'],
          ['public-waiting-count', 'publicWaiting'],
          ['public-playing-count', 'publicPlaying'],
        ])
          $(id).textContent = counts ? String(counts[key]) : '—';
        $('room-activity-state').textContent = counts
          ? activityText.approximate
          : activityText.unavailable;
        $('room-activity').classList.toggle('unavailable', !counts);
      },
    });
    document.addEventListener('visibilitychange', () => roomActivity.refresh());
    roomActivity.start();
  } else {
    $('room-activity').hidden = true;
  }
  costumeUI = new CostumeSelector({
    room,
    library: costumes,
    status,
    layout: () => $('layout').value,
    changed: update,
  });
  ticker.maxFPS = matchSettings().fps;
  ticker.add(() => {
    session.tick();
    if (session.epoch) costumes.apply(game, session.skins);
    if (
      !busy &&
      room.isHost &&
      !room.closed &&
      session.phase === 'finished' &&
      session.epoch !== autoReturnedEpoch
    ) {
      autoReturnedEpoch = session.epoch;
      run(returnToLobby);
    }
    if (classicUI) classicUI.render();
    renderer.render(stage);
  });
  ticker.start();
  if (process.env.NODE_ENV === 'development')
    window.__volley = {
      game,
      session,
      room,
      updates,
      diagnostics,
      quickMatch,
      roomActivity,
      costumes,
      version: CLIENT_VERSION,
    };
  classicUI = setUpClassicUI({
    room,
    session,
    game,
    renderer,
    setVisibility,
    transferHost: (id) => run(() => room.transferHost(id)),
    applySettings: (value) =>
      run(async () => {
        if (!room.isHost) return;
        const checked = matchSettings(value);
        if (checked.topology !== room.data.settings.topology) {
          await room.rebuildNetwork(checked);
        } else if (session.epoch) {
          if (canUpdateLive(session.settings, checked))
            await session.updateLiveSettings(checked);
          else {
            await updates.ensureCurrent();
            await session.start(checked);
          }
        }
        updateSettingsForm(checked);
        status(text('Game options applied.', '경기 설정을 적용했습니다.'));
      }),
  });
  updateSettingsForm(matchSettings());
  renderPositions();
  update();
  status(
    text(
      'Ready. Create a room or find a friend’s room.',
      '준비되었습니다. 방을 만들거나 친구의 방을 찾으세요.'
    )
  );
  $('settings-form').addEventListener('submit', (event) =>
    event.preventDefault()
  );
  $('layout').addEventListener('change', () => {
    renderPositions();
    costumeUI.update();
  });
  $('allow-spectating').checked =
    localStorageWrapper.get('allowSpectating') === 'true';
  $('allow-spectating').addEventListener('change', () =>
    localStorageWrapper.set(
      'allowSpectating',
      String($('allow-spectating').checked)
    )
  );
  $('quick-match').addEventListener('click', () =>
    run(async () => {
      await updates.ensureCurrent();
      await quickMatch.start({
        name: namesFromForm(),
        layout: $('layout').value,
        settings: settingsFromForm(),
        allowSpectate:
          $('layout').value === 'four' && $('allow-spectating').checked,
      });
    })
  );
  $('cancel-search').addEventListener('click', () => {
    quickMatch.stop();
  });
  $('create').addEventListener('click', () =>
    run(async () => {
      await room.create(
        namesFromForm(),
        $('layout').value,
        slotsFromForm(),
        settingsFromForm()
      );
      status(
        text(
          'Room created. Choose a slot and share the invitation link.',
          '방을 만들었습니다. 자리를 고르고 초대 링크를 공유하세요.'
        )
      );
      update();
    }, 'create')
  );
  const join = () =>
    run(async () => {
      const id = normalizeRoomCode($('room-id').value);
      if (!/^[a-z0-9]{20}$/.test(id))
        throw new Error(
          text('Enter the 20-character room ID.', '20자리 방 ID를 입력하세요.')
        );
      await store.identity();
      const data = await store.peek(id);
      if (!data || data.schema !== ROOM_SCHEMA || data.status !== 'lobby')
        throw new Error(
          text(
            'Room not found, or the match has already started.',
            '방이 없거나 이미 경기가 시작되었습니다.'
          )
        );
      $('layout').value = data.layout;
      renderPositions();
      status(text('Connecting to the host…', '방장에게 연결 중…'));
      // Invitation/code joins may spectate an ongoing solo match, including
      // private rooms, independently of the Quick Match spectating preference.
      await room.join(
        id,
        namesFromForm(),
        slotsFromForm(),
        undefined,
        false,
        true
      );
      update();
    }, true);
  $('join').addEventListener('click', join);
  $('room-id').addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      if (!$('join').disabled) $('join').click();
    }
  });
  $('leave').addEventListener('click', () =>
    run(async () => {
      if (quickMatch.active) await quickMatch.stop();
      await room.leave();
      session.stop();
      renderPositions();
      status(text('Left the room.', '방에서 나왔습니다.'));
    })
  );
  $('start').addEventListener('click', () =>
    run(async () => {
      await updates.ensureCurrent();
      if (!$('settings-form').reportValidity()) return;
      await session.start(settingsFromForm());
      if (quickMatch.active) await quickMatch.stop();
      status(text('Match started.', '경기를 시작했습니다.'));
      update();
    })
  );
  $('pause').addEventListener('click', () => {
    session.pause();
    update();
  });
  $('back-lobby').addEventListener('click', () => run(returnToLobby));
  $('room-visibility').addEventListener('change', () =>
    setVisibility($('room-visibility').value)
  );
  $('copy-link').addEventListener('click', async () => {
    const button = $('copy-link');
    if (button.getAttribute('aria-busy') === 'true') return;
    feedback.clearCopy(button);
    button.setAttribute('aria-busy', 'true');
    try {
      await navigator.clipboard.writeText($('invite-link').value);
      feedback.copied(button);
      status(text('Invitation link copied.', '초대 링크를 복사했습니다.'));
    } catch (error) {
      $('invite-link').select();
      status(
        text(
          'Copy the selected invitation link.',
          '선택된 초대 링크를 복사하세요.'
        )
      );
    } finally {
      button.removeAttribute('aria-busy');
    }
  });
  $('copy-code').addEventListener('click', async () => {
    if (!room.id) return;
    const button = $('copy-code');
    if (button.getAttribute('aria-busy') === 'true') return;
    feedback.clearCopy(button);
    button.setAttribute('aria-busy', 'true');
    try {
      await navigator.clipboard.writeText(formatRoomCode(room.id));
      feedback.copied(button);
      status(text('Room code copied.', '방 코드를 복사했습니다.'));
    } catch (error) {
      const range = document.createRange();
      range.selectNodeContents($('room-code'));
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      status(
        text('Copy the selected room code.', '선택된 방 코드를 복사하세요.')
      );
    } finally {
      button.removeAttribute('aria-busy');
    }
  });
  $('controls').addEventListener('change', () => {
    session.controls($('controls').value);
    update();
  });
  document.querySelectorAll('input,select').forEach((input) => {
    input.addEventListener('keydown', (event) => event.stopPropagation());
    input.addEventListener('keyup', (event) => event.stopPropagation());
  });
  window.addEventListener('beforeunload', () => {
    diagnostics.stop();
    roomActivity?.stop();
    if (quickMatch.active) quickMatch.stop();
    if (!room.closed) {
      session.stop();
      room.leave().catch(() => {});
    }
  });
  if (params.get('room')) {
    $('room-id').value = params.get('room');
  }
}
boot().catch((error) =>
  status(
    text('Could not load the game: ', '게임을 불러오지 못했습니다: ') +
      error.message,
    true
  )
);
