import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import { GameHUD } from './components/GameHUD';
import { InventoryModal } from './components/InventoryModal';
import { LobbyModal } from './components/LobbyModal';
import { WorldMapModal } from './components/WorldMapModal';
import { SurvivalScene } from './game/SurvivalScene';
import {
  DEFAULT_RENDER_DISTANCE,
  HUD_THROTTLE_MS,
  clampRenderDistance,
  type RenderPerfStats,
} from './game/atmosphere';
import { soundEngine } from './game/audio';
import {
  HOTBAR_SIZE,
  INVENTORY_SIZE,
  MAP_CELL_SIZE,
  MAP_REVEAL_RADIUS,
  countItemInInventory,
  isInsideLeanToShelter,
  isValidPlayerSkinId,
  waterDepthAt,
  type CameraPreset,
  type ChatMessage,
  type GameDeltaSnapshot,
  type GameEvent,
  type GameSnapshot,
  type GraphicsQuality,
  type InventorySlot,
  type PlayerSkinId,
  type PlayerState,
  type ResourceNodeState,
  type StructureKind,
  type ToolMode,
  type WaypointKind,
} from './shared/gameTypes';

const EMPTY_INVENTORY: (InventorySlot | null)[] = Array.from(
  { length: INVENTORY_SIZE },
  () => null
);

function getOrCreateClientId(): string {
  try {
    const existing = window.sessionStorage.getItem('vatra_client_id');
    if (existing) return existing;
    const id =
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `c_${Math.random().toString(36).slice(2)}_${Date.now()}`;
    window.sessionStorage.setItem('vatra_client_id', id);
    return id;
  } catch {
    return `c_${Math.random().toString(36).slice(2)}_${Date.now()}`;
  }
}

function readSavedQuality(): GraphicsQuality {
  try {
    const v = window.localStorage.getItem('vatra_quality');
    if (v === 'low' || v === 'medium' || v === 'high') return v;
  } catch {
    // ignore storage errors
  }
  return 'medium';
}

function readSavedRenderDistance(): number {
  try {
    const raw = window.localStorage.getItem('vatra_render_dist');
    if (raw != null) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed)) return clampRenderDistance(parsed);
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_RENDER_DISTANCE;
}

function readSavedVolume(): number {
  try {
    const raw = window.localStorage.getItem('vatra_volume');
    if (raw != null) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed)) return Math.max(0, Math.min(150, Math.round(parsed)));
    }
  } catch {
    // ignore storage errors
  }
  return 100;
}

function readSavedSkin(): PlayerSkinId {
  try {
    const params = new URLSearchParams(window.location.search);
    const paramSkin = params.get('skin');
    if (isValidPlayerSkinId(paramSkin)) return paramSkin;
    const saved = window.localStorage.getItem('vatra_skin');
    if (isValidPlayerSkinId(saved)) return saved;
  } catch {
    // ignore storage errors
  }
  return 'girl1';
}

function computeHudSignature(snap: GameSnapshot, myId: string): string {
  const me = snap.players.find((p) => p.id === myId);
  let hostileCount = 0;
  for (let i = 0; i < snap.enemies.length; i++) {
    if (snap.enemies[i].kind !== 'deer') hostileCount++;
  }

  let rosterSig = '';
  for (let i = 0; i < snap.players.length; i++) {
    const pl = snap.players[i];
    rosterSig += `${pl.id}:${pl.downed ? 1 : 0}:${Math.round(pl.hp)}:${Math.round(pl.reviveProgress * 100)}|`;
  }

  let meSig = 'none';
  if (me) {
    let hotbarSig = '';
    for (let i = 0; i < HOTBAR_SIZE; i++) {
      const sl = me.inventory[i];
      hotbarSig += sl ? `${sl.itemId}:${sl.count},` : '_,';
    }
    let interactKind = '';
    if (!me.downed) {
      for (let i = 0; i < snap.structures.length; i++) {
        const st = snap.structures[i];
        if (st.kind === 'trap' && st.trapHasCatch && Math.hypot(st.x - me.x, st.z - me.z) <= 3.2) {
          interactKind = 'trap';
          break;
        }
      }
      if (!interactKind && Math.hypot(me.x, me.z) <= 4.8) {
        interactKind = 'hearth';
      }
    }
    const arrows = countItemInInventory(me.inventory, 'arrow');
    const salves = countItemInInventory(me.inventory, 'healing_salve');
    const meats = countItemInInventory(me.inventory, 'meat');
    const cookedMeats = countItemInInventory(me.inventory, 'cooked_meat');
    const cookedBerries = countItemInInventory(me.inventory, 'cooked_berry');
    const distBucket = Math.round(Math.hypot(me.x, me.z) * 0.5);
    const inWaterBit = waterDepthAt(me.x, me.z) > 0.05 ? 1 : 0;
    const inShelterBit = isInsideLeanToShelter(me.x, me.z, snap.structures) ? 1 : 0;
    const warmthSec = Math.ceil(me.warmthLeft ?? 0);
    const cookSig = me.cookingItem
      ? `${me.cookingItem}:${Math.round((me.cookingProgress ?? 0) * 10)}`
      : '';
    meSig = `${Math.round(me.hp)}|${Math.round(me.hunger)}|${me.wood}|${me.stone}|${me.berries}|${arrows}|${salves}|${meats}|${cookedMeats}|${cookedBerries}|${warmthSec}|${cookSig}|${me.activeSlot}|${me.equippedItem ?? ''}|${distBucket}|${inWaterBit}|${inShelterBit}|${interactKind}|${hotbarSig}`;
  }

  const wSig = snap.weather
    ? `${snap.weather.current}:${snap.weather.next}:${Math.round(snap.weather.weatherBlend * 10)}:${Math.round(snap.weather.temperatureC)}`
    : 'none';
  const readyTraps = snap.structures.reduce(
    (acc, st) => acc + (st.kind === 'trap' && st.trapHasCatch ? 1 : 0),
    0
  );
  return `${snap.roomId}|${snap.phase}|${snap.dayCount}|${Math.ceil(snap.phaseTimeLeft)}|${wSig}|${snap.hearthHp}|${Math.round(snap.hearthFuel)}|${snap.hearthLevel}|${readyTraps}|${snap.totalKills}|${snap.structures.length}|${hostileCount}|${rosterSig}|${meSig}`;
}

export default function App() {
  const initialRoomCode = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    return (params.get('room') || '').toUpperCase();
  }, []);
  const shouldAutoStart = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('autostart') === '1';
  }, []);
  const autoStartTriggeredRef = useRef(false);

  const clientId = useMemo(() => getOrCreateClientId(), []);

  const socketRef = useRef<Socket | null>(null);
  const snapshotRef = useRef<GameSnapshot | null>(null);
  const eventsQueueRef = useRef<GameEvent[]>([]);
  const discoveredResourcesRef = useRef<Map<string, ResourceNodeState>>(new Map());
  const exploredSetRef = useRef<Set<string>>(new Set());
  const resourcesMapRef = useRef<Map<string, ResourceNodeState>>(new Map());
  const sessionRef = useRef<{ roomId: string; playerName: string; skinId: PlayerSkinId } | null>(null);
  const perfStatsRef = useRef<RenderPerfStats>({
    fps: 0,
    frameMs: 0,
    calls: 0,
    triangles: 0,
    windShield: 0,
  });

  const [inGame, setInGame] = useState(false);
  const [pingMs, setPingMs] = useState<number>(0);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [localPlayerId, setLocalPlayerId] = useState('');
  const [hudSnapshot, setHudSnapshot] = useState<GameSnapshot | null>(null);
  const [activeTool, setActiveTool] = useState<ToolMode>('axe');
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('firstperson');
  const [graphicsQuality, setGraphicsQuality] = useState<GraphicsQuality>(readSavedQuality);
  const [renderDistance, setRenderDistance] = useState<number>(readSavedRenderDistance);
  const [volume, setVolume] = useState<number>(readSavedVolume);
  const [selectedSkin, setSelectedSkin] = useState<PlayerSkinId>(readSavedSkin);
  const [pointerLocked, setPointerLocked] = useState(false);
  const [inventoryOpen, setInventoryOpen] = useState(false);
  const [mapOpen, setMapOpen] = useState(false);
  const mapOpenRef = useRef(false);
  mapOpenRef.current = mapOpen;
  const [muted, setMuted] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);

  useEffect(() => {
    soundEngine.setVolume(volume / 100);
  }, [volume]);

  useEffect(() => {
    const socket = io({
      autoConnect: true,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 600,
      reconnectionDelayMax: 4000,
      timeout: 20000,
      transports: ['websocket', 'polling'],
    });
    socketRef.current = socket;

    let lastHudUpdate = 0;
    let lastHudSig = '';

    const processSyncedSnapshot = (snap: GameSnapshot, hasUrgentInvChange: boolean) => {
      snapshotRef.current = snap;
      const myId = socket.id || '';
      let myPl: PlayerState | undefined;
      for (let i = 0; i < snap.players.length; i++) {
        if (snap.players[i].id === myId) {
          myPl = snap.players[i];
          break;
        }
      }
      if (myPl) {
        setActiveTool((prev) => (prev === myPl.tool ? prev : myPl.tool));
      }

      const now = performance.now();
      const nextSig = computeHudSignature(snap, myId);
      const changed = nextSig !== lastHudSig;
      if (
        hasUrgentInvChange ||
        snap.phase === 'gameover' ||
        (mapOpenRef.current && now - lastHudUpdate >= HUD_THROTTLE_MS) ||
        (changed && (now - lastHudUpdate >= HUD_THROTTLE_MS || lastHudSig === ''))
      ) {
        lastHudUpdate = now;
        lastHudSig = nextSig;
        setHudSnapshot(snap);
      }
    };

    const discoverVisibleResources = (
      candidates: ResourceNodeState[],
      players: PlayerState[]
    ) => {
      const explored = exploredSetRef.current;
      for (const res of candidates) {
        if (res.respawnAt !== 0 || discoveredResourcesRef.current.has(res.id)) continue;
        const gx = Math.floor(res.x / MAP_CELL_SIZE);
        const gz = Math.floor(res.z / MAP_CELL_SIZE);
        if (explored.has(`${gx},${gz}`)) {
          discoveredResourcesRef.current.set(res.id, res);
          continue;
        }
        for (const pl of players) {
          if (Math.hypot(pl.x - res.x, pl.z - res.z) <= MAP_REVEAL_RADIUS) {
            discoveredResourcesRef.current.set(res.id, res);
            break;
          }
        }
      }
    };

    socket.on('connect', () => {
      if (socket.id) setLocalPlayerId(socket.id);
      if (sessionRef.current) {
        const { roomId, playerName, skinId } = sessionRef.current;
        socket.emit(
          'room:join',
          { roomId, playerName, clientId, skinId },
          (res: { ok: boolean; roomId?: string; playerId?: string }) => {
            if (res?.ok && res.playerId) {
              setLocalPlayerId(res.playerId);
            }
          }
        );
      }
    });

    socket.on('game:state', (rawSnap: GameSnapshot) => {
      resourcesMapRef.current.clear();
      for (const r of rawSnap.resources) {
        resourcesMapRef.current.set(r.id, r);
      }
      exploredSetRef.current = new Set(rawSnap.exploredCells);

      const normalizedPlayers: PlayerState[] = rawSnap.players.map((p) => ({
        ...p,
        inventory: p.inventory ?? EMPTY_INVENTORY,
      }));
      const fullSnap: GameSnapshot = {
        ...rawSnap,
        players: normalizedPlayers,
      };

      discoverVisibleResources(fullSnap.resources, fullSnap.players);
      processSyncedSnapshot(fullSnap, true);
    });

    socket.on('game:delta', (delta: GameDeltaSnapshot) => {
      const prev = snapshotRef.current;
      if (!prev) return;

      // Merge players while preserving local inventory if omitted on unchanged ticks
      const prevPlayersById = new Map<string, PlayerState>();
      for (const p of prev.players) prevPlayersById.set(p.id, p);

      let myInvChanged = false;
      const myId = socket.id || '';
      const mergedPlayers: PlayerState[] = delta.players.map((p) => {
        const oldP = prevPlayersById.get(p.id);
        if (p.id === myId && p.inventory) {
          myInvChanged = true;
        }
        return {
          ...p,
          inventory: p.inventory ?? oldP?.inventory ?? EMPTY_INVENTORY,
        };
      });

      // Merge resources delta
      let nextResources = prev.resources;
      if (delta.resourcesUpsert || delta.resourcesRemoved) {
        const rMap = resourcesMapRef.current;
        if (delta.resourcesRemoved) {
          for (const id of delta.resourcesRemoved) rMap.delete(id);
        }
        if (delta.resourcesUpsert) {
          for (const r of delta.resourcesUpsert) rMap.set(r.id, r);
        }
        nextResources = Array.from(rMap.values());
      }

      // Merge explored cells delta
      let nextExplored = prev.exploredCells;
      if (delta.exploredAdded && delta.exploredAdded.length > 0) {
        for (const cell of delta.exploredAdded) {
          exploredSetRef.current.add(cell);
        }
        nextExplored = [...prev.exploredCells, ...delta.exploredAdded];
      }

      if (delta.resourcesUpsert || delta.exploredAdded) {
        discoverVisibleResources(delta.resourcesUpsert ?? nextResources, mergedPlayers);
      }

      const merged: GameSnapshot = {
        roomId: delta.roomId,
        dayCount: delta.dayCount,
        phase: delta.phase,
        phaseTimeLeft: delta.phaseTimeLeft,
        phaseDuration: delta.phaseDuration,
        weather: delta.weather,
        hearthHp: delta.hearthHp,
        hearthMaxHp: delta.hearthMaxHp,
        hearthFuel: delta.hearthFuel,
        hearthLevel: delta.hearthLevel,
        players: mergedPlayers,
        resources: nextResources,
        structures: delta.structures ?? prev.structures,
        flares: delta.flares ?? prev.flares,
        enemies: delta.enemies,
        projectiles: delta.projectiles,
        pings: delta.pings ?? prev.pings,
        waypoints: delta.waypoints ?? prev.waypoints,
        exploredCells: nextExplored,
        totalKills: delta.totalKills,
        startedAt: delta.startedAt,
        serverTime: delta.serverTime,
      };

      processSyncedSnapshot(merged, myInvChanged);
    });

    socket.on('game:events', (events: GameEvent[]) => {
      if (Array.isArray(events)) {
        eventsQueueRef.current.push(...events);
      }
    });

    socket.on('chat:msg', (msg: ChatMessage) => {
      setChatMessages((prev) => [...prev.slice(-24), msg]);
    });

    const measurePing = () => {
      if (!socket.connected) return;
      const sentAt = performance.now();
      socket.emit('net:ping', sentAt, (echoSentAt: number) => {
        const rtt = Math.max(1, Math.round(performance.now() - (typeof echoSentAt === 'number' ? echoSentAt : sentAt)));
        setPingMs(rtt);
      });
    };
    socket.on('connect', measurePing);
    const pingTimer = window.setInterval(measurePing, 2000);

    return () => {
      window.clearInterval(pingTimer);
      socket.disconnect();
      socketRef.current = null;
    };
  }, [clientId]);

  const handleSelectSkin = useCallback((skinId: PlayerSkinId) => {
    setSelectedSkin(skinId);
    try {
      window.localStorage.setItem('vatra_skin', skinId);
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleJoinRoom = useCallback(
    (roomId: string, playerName: string, skinId: PlayerSkinId = selectedSkin) => {
      const socket = socketRef.current;
      if (!socket) return;
      setConnecting(true);
      setError(null);
      handleSelectSkin(skinId);
      socket.emit(
        'room:join',
        { roomId, playerName, clientId, skinId },
        (res: { ok: boolean; roomId?: string; playerId?: string; error?: string }) => {
          setConnecting(false);
          if (!res?.ok || !res.roomId) {
            setError(res?.error || 'Не вдалося приєднатися до кімнати');
            return;
          }
          sessionRef.current = { roomId: res.roomId, playerName, skinId };
          if (res.playerId) setLocalPlayerId(res.playerId);
          const url = new URL(window.location.href);
          url.searchParams.set('room', res.roomId);
          window.history.replaceState({}, '', url.toString());
          discoveredResourcesRef.current.clear();
          exploredSetRef.current.clear();
          resourcesMapRef.current.clear();
          setChatMessages([]);
          setInventoryOpen(false);
          setMapOpen(false);
          setInGame(true);
        }
      );
    },
    [clientId, handleSelectSkin, selectedSkin]
  );

  useEffect(() => {
    document.body.dataset.state = !inGame
      ? 'title'
      : hudSnapshot?.phase === 'gameover'
        ? 'gameover'
        : 'playing';
  }, [inGame, hudSnapshot?.phase]);

  useEffect(() => {
    if (!shouldAutoStart || autoStartTriggeredRef.current || inGame) return;
    const socket = socketRef.current;
    if (!socket) return;
    const trigger = () => {
      if (autoStartTriggeredRef.current) return;
      autoStartTriggeredRef.current = true;
      handleJoinRoom(initialRoomCode, 'Мандрівник', selectedSkin);
    };
    if (socket.connected) {
      trigger();
    } else {
      socket.once('connect', trigger);
      return () => {
        socket.off('connect', trigger);
      };
    }
  }, [shouldAutoStart, inGame, handleJoinRoom, initialRoomCode, selectedSkin]);

  const handleLeave = useCallback(() => {
    sessionRef.current = null;
    snapshotRef.current = null;
    discoveredResourcesRef.current.clear();
    exploredSetRef.current.clear();
    resourcesMapRef.current.clear();
    setHudSnapshot(null);
    setInventoryOpen(false);
    setMapOpen(false);
    setInGame(false);
    if (socketRef.current) {
      socketRef.current.emit('room:leave');
      socketRef.current.disconnect();
      socketRef.current.connect();
    }
  }, []);

  const handleInput = useCallback(
    (input: {
      moveX: number;
      moveZ: number;
      rotY: number;
      sprint: boolean;
      jump: boolean;
      tool: ToolMode;
      windShield?: number;
      seq?: number;
    }) => {
      socketRef.current?.emit('player:input', input);
    },
    []
  );

  const handleAttackStart = useCallback(() => {
    socketRef.current?.emit('player:attackStart');
  }, []);

  const handleAction = useCallback((
    aimX: number,
    aimZ: number,
    mode?: 'axe' | 'bow',
    attackType?: 'combo' | 'heavy',
    comboIndex?: number
  ) => {
    socketRef.current?.emit('player:action', { aimX, aimZ, mode, attackType, comboIndex });
  }, []);

  const handleBuild = useCallback((kind: StructureKind, x: number, z: number, rotY: number) => {
    socketRef.current?.emit('player:build', { kind, x, z, rotY });
  }, []);

  const handlePing = useCallback((x: number, z: number) => {
    socketRef.current?.emit('player:ping', { x, z, label: 'Сюди!' });
  }, []);

  const handleWhistle = useCallback(() => {
    socketRef.current?.emit('player:whistle');
  }, []);

  const handleStoke = useCallback(() => {
    socketRef.current?.emit('player:stoke');
  }, []);

  const handleEat = useCallback(() => {
    socketRef.current?.emit('player:eat');
  }, []);

  const handleCook = useCallback(() => {
    socketRef.current?.emit('player:cook');
  }, []);

  const handleSelectSlot = useCallback((slot: number) => {
    socketRef.current?.emit('inventory:selectSlot', { slot });
  }, []);

  const handleMoveItem = useCallback((fromSlot: number, toSlot: number) => {
    socketRef.current?.emit('inventory:move', { fromSlot, toSlot });
  }, []);

  const handleCraft = useCallback((recipeId: string) => {
    socketRef.current?.emit('inventory:craft', { recipeId });
  }, []);

  const handleUseSlot = useCallback((slot?: number) => {
    socketRef.current?.emit('inventory:use', { slot });
  }, []);

  const handleAddWaypoint = useCallback(
    (x: number, z: number, kind: WaypointKind, label: string) => {
      socketRef.current?.emit('map:addWaypoint', { x, z, kind, label });
    },
    []
  );

  const handleRemoveWaypoint = useCallback((id: string) => {
    socketRef.current?.emit('map:removeWaypoint', { id });
  }, []);

  const handleToggleInventory = useCallback(() => {
    setInventoryOpen((prev) => {
      const next = !prev;
      if (next) {
        setMapOpen(false);
        if (document.pointerLockElement) document.exitPointerLock?.();
      }
      return next;
    });
  }, []);

  const handleToggleMap = useCallback(() => {
    setMapOpen((prev) => {
      const next = !prev;
      if (next) {
        setInventoryOpen(false);
        if (document.pointerLockElement) document.exitPointerLock?.();
      }
      return next;
    });
  }, []);

  const handleSendChat = useCallback((text: string) => {
    socketRef.current?.emit('chat:send', text);
  }, []);

  const handleRestart = useCallback(() => {
    discoveredResourcesRef.current.clear();
    exploredSetRef.current.clear();
    setInventoryOpen(false);
    setMapOpen(false);
    socketRef.current?.emit('game:restart');
  }, []);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      soundEngine.muted = next;
      return next;
    });
  }, []);

  const handleToggleCamera = useCallback(() => {
    setCameraPreset((prev) => {
      if (prev === 'firstperson') {
        if (document.pointerLockElement) document.exitPointerLock?.();
        return 'tactical';
      }
      if (prev === 'tactical') return 'close';
      return 'firstperson';
    });
  }, []);

  const handleChangeQuality = useCallback((quality: GraphicsQuality) => {
    setGraphicsQuality(quality);
    try {
      window.localStorage.setItem('vatra_quality', quality);
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleChangeRenderDistance = useCallback((distance: number) => {
    const clamped = clampRenderDistance(distance);
    setRenderDistance(clamped);
    try {
      window.localStorage.setItem('vatra_render_dist', String(clamped));
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleChangeVolume = useCallback((nextVolume: number) => {
    const clamped = Math.max(0, Math.min(150, Math.round(nextVolume)));
    setVolume(clamped);
    try {
      window.localStorage.setItem('vatra_volume', String(clamped));
    } catch {
      // ignore storage errors
    }
  }, []);

  const localPlayer = useMemo(
    () => hudSnapshot?.players.find((p) => p.id === localPlayerId) ?? null,
    [hudSnapshot, localPlayerId]
  );

  return (
    <main className="relative w-screen h-screen overflow-hidden bg-[#141614]">
      <SurvivalScene
        snapshotRef={snapshotRef}
        eventsQueueRef={eventsQueueRef}
        perfStatsRef={perfStatsRef}
        localPlayerId={localPlayerId}
        activeTool={activeTool}
        cameraPreset={cameraPreset}
        graphicsQuality={graphicsQuality}
        renderDistance={renderDistance}
        inGame={inGame}
        inventoryOpen={inventoryOpen || mapOpen}
        onInput={handleInput}
        onAttackStart={handleAttackStart}
        onAction={handleAction}
        onBuild={handleBuild}
        onPing={handlePing}
        onWhistle={handleWhistle}
        onStoke={handleStoke}
        onEat={handleEat}
        onCook={handleCook}
        onSelectSlot={handleSelectSlot}
        onUseSlot={handleUseSlot}
        onPointerLockChange={setPointerLocked}
      />

      {!inGame && (
        <LobbyModal
          initialRoomCode={initialRoomCode}
          selectedSkin={selectedSkin}
          onSelectSkin={handleSelectSkin}
          connecting={connecting}
          error={error}
          onJoinRoom={handleJoinRoom}
        />
      )}

      {inGame && hudSnapshot && (
        <GameHUD
          snapshot={hudSnapshot}
          perfStatsRef={perfStatsRef}
          pingMs={pingMs}
          localPlayerId={localPlayerId}
          activeTool={activeTool}
          cameraPreset={cameraPreset}
          graphicsQuality={graphicsQuality}
          renderDistance={renderDistance}
          volume={volume}
          pointerLocked={pointerLocked}
          inventoryOpen={inventoryOpen}
          mapOpen={mapOpen}
          muted={muted}
          chatMessages={chatMessages}
          onSelectSlot={handleSelectSlot}
          onToggleInventory={handleToggleInventory}
          onToggleMap={handleToggleMap}
          onStoke={handleStoke}
          onEat={handleEat}
          onCook={handleCook}
          onToggleCamera={handleToggleCamera}
          onChangeQuality={handleChangeQuality}
          onChangeRenderDistance={handleChangeRenderDistance}
          onChangeVolume={handleChangeVolume}
          onToggleMute={handleToggleMute}
          onSendChat={handleSendChat}
          onRestart={handleRestart}
          onLeave={handleLeave}
        />
      )}

      {inGame && inventoryOpen && localPlayer && hudSnapshot?.phase !== 'gameover' && (
        <InventoryModal
          player={localPlayer}
          onClose={() => setInventoryOpen(false)}
          onMoveItem={handleMoveItem}
          onSelectHotbar={handleSelectSlot}
          onCraft={handleCraft}
          onUseItem={handleUseSlot}
        />
      )}

      {inGame && mapOpen && hudSnapshot && hudSnapshot.phase !== 'gameover' && (
        <WorldMapModal
          snapshot={hudSnapshot}
          localPlayerId={localPlayerId}
          discoveredResourcesRef={discoveredResourcesRef}
          onClose={() => setMapOpen(false)}
          onAddWaypoint={handleAddWaypoint}
          onRemoveWaypoint={handleRemoveWaypoint}
        />
      )}
    </main>
  );
}
