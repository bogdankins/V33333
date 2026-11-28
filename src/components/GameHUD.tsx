import React, { memo, useEffect, useRef, useState } from 'react';
import {
  Check,
  Cloud,
  CloudSnow,
  Copy,
  DoorOpen,
  Eye,
  EyeOff,
  Flame,
  Heart,
  Map as MapIcon,
  MessageSquare,
  Moon,
  Package,
  RotateCcw,
  Send,
  Shield,
  Snowflake,
  Sun,
  Sunset,
  Utensils,
  Volume2,
  VolumeX,
  Wind,
} from 'lucide-react';
import {
  MAX_RENDER_DISTANCE,
  MIN_RENDER_DISTANCE,
  PERF_STATS_INTERVAL_MS,
  WEATHER_LABELS_UK,
  computeBlizzardStrength,
  computeFrostIntensity,
  type RenderPerfStats,
} from '../game/atmosphere';
import {
  CAMPFIRE_COOK_RADIUS,
  HEARTH_FUEL_COST_WOOD,
  HOTBAR_SIZE,
  ITEMS,
  countItemInInventory,
  getHearthSafeRadius,
  getHotbarKeyLabel,
  isDuskPhase,
  isInsideLeanToShelter,
  resolvePlayerSkin,
  waterDepthAt,
  type CameraPreset,
  type ChatMessage,
  type GameSnapshot,
  type GraphicsQuality,
  type ToolMode,
} from '../shared/gameTypes';
import { ItemIcon } from './ItemIcon';

const QUALITY_OPTIONS: { id: GraphicsQuality; label: string; title: string }[] = [
  { id: 'low', label: 'Низ', title: 'Низька якість (макс. FPS, без тіней, до 25 частинок вогню)' },
  { id: 'medium', label: 'Сер', title: 'Середня якість (баланс, м’які тіні 1024px)' },
  { id: 'high', label: 'Вис', title: 'Висока якість (чіткі тіні та повна деталізація сцени)' },
];

interface GameHUDProps {
  snapshot: GameSnapshot;
  perfStatsRef: React.MutableRefObject<RenderPerfStats>;
  pingMs: number;
  localPlayerId: string;
  activeTool: ToolMode;
  cameraPreset: CameraPreset;
  graphicsQuality: GraphicsQuality;
  renderDistance: number;
  volume: number;
  pointerLocked: boolean;
  inventoryOpen: boolean;
  mapOpen: boolean;
  muted: boolean;
  chatMessages: ChatMessage[];
  onSelectSlot: (slot: number) => void;
  onToggleInventory: () => void;
  onToggleMap: () => void;
  onStoke: () => void;
  onEat: () => void;
  onCook: () => void;
  onToggleCamera: () => void;
  onChangeQuality: (quality: GraphicsQuality) => void;
  onChangeRenderDistance: (distance: number) => void;
  onChangeVolume: (volume: number) => void;
  onToggleMute: () => void;
  onSendChat: (text: string) => void;
  onRestart: () => void;
  onLeave: () => void;
}

export const GameHUD: React.FC<GameHUDProps> = memo(function GameHUD({
  snapshot,
  perfStatsRef,
  pingMs,
  localPlayerId,
  activeTool,
  cameraPreset,
  graphicsQuality,
  renderDistance,
  volume,
  pointerLocked,
  inventoryOpen,
  mapOpen,
  muted,
  chatMessages,
  onSelectSlot,
  onToggleInventory,
  onToggleMap,
  onStoke,
  onEat,
  onCook,
  onToggleCamera,
  onChangeQuality,
  onChangeRenderDistance,
  onChangeVolume,
  onToggleMute,
  onSendChat,
  onRestart,
  onLeave,
}) {
  const [hintsHidden, setHintsHidden] = useState(false);
  const [showPerfStats, setShowPerfStats] = useState(false);
  const [perfStats, setPerfStats] = useState<RenderPerfStats>({
    fps: 0,
    frameMs: 0,
    calls: 0,
    triangles: 0,
    windShield: 0,
  });
  const [chatOpen, setChatOpen] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const [copied, setCopied] = useState(false);
  const [phaseBanner, setPhaseBanner] = useState<'night' | 'day' | null>(null);
  const prevPhaseRef = useRef(snapshot.phase);

  useEffect(() => {
    const syncStats = () => {
      const cur = perfStatsRef.current;
      setPerfStats((prev) =>
        prev.fps === cur.fps &&
        prev.frameMs === cur.frameMs &&
        prev.calls === cur.calls &&
        prev.triangles === cur.triangles &&
        Math.abs(prev.windShield - cur.windShield) < 0.02
          ? prev
          : { ...cur }
      );
    };
    syncStats();
    const timer = window.setInterval(syncStats, PERF_STATS_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [perfStatsRef]);

  useEffect(() => {
    if (snapshot.phase !== prevPhaseRef.current) {
      const next = snapshot.phase;
      prevPhaseRef.current = next;
      if (next === 'night' || next === 'day') {
        setPhaseBanner(next);
        const timer = window.setTimeout(() => setPhaseBanner(null), 4200);
        return () => window.clearTimeout(timer);
      } else {
        setPhaseBanner(null);
      }
    }
  }, [snapshot.phase]);

  const me = snapshot.players.find((p) => p.id === localPlayerId);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'F3') {
        e.preventDefault();
        setShowPerfStats((prev) => !prev);
        return;
      }
      if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
        return;
      }
      if (e.code === 'KeyI' || e.code === 'Tab') {
        e.preventDefault();
        onToggleInventory();
      } else if (e.code === 'KeyM') {
        e.preventDefault();
        onToggleMap();
      } else if (e.code === 'Escape') {
        if (mapOpen) onToggleMap();
        else if (inventoryOpen) onToggleInventory();
      } else if (e.code === 'KeyH' && !inventoryOpen && !mapOpen) {
        setHintsHidden((prev) => !prev);
      } else if (e.code === 'KeyV' && !inventoryOpen && !mapOpen) {
        onToggleCamera();
      } else if (e.code === 'Enter' && !inventoryOpen && !mapOpen) {
        setChatOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [inventoryOpen, mapOpen, onToggleCamera, onToggleInventory, onToggleMap]);

  const copyRoomLink = () => {
    const url = new URL(window.location.href);
    url.searchParams.set('room', snapshot.roomId);
    navigator.clipboard?.writeText(url.toString()).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const formatTimer = (sec: number) => {
    const s = Math.max(0, Math.ceil(sec));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}:${String(rem).padStart(2, '0')}`;
  };

  const handleChatSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (chatInput.trim()) {
      onSendChat(chatInput.trim());
      setChatInput('');
    }
  };

  const hearthHpPct = Math.max(0, Math.min(100, (snapshot.hearthHp / snapshot.hearthMaxHp) * 100));
  const hearthFuelPct = Math.max(0, Math.min(100, snapshot.hearthFuel));
  const safeRadiusExact = getHearthSafeRadius(snapshot.hearthFuel, snapshot.hearthLevel);
  const safeLightRadius = Math.round(safeRadiusExact);
  const distToHearth = me ? Math.hypot(me.x, me.z) : 0;
  const inIcyWater = Boolean(me && !me.downed && waterDepthAt(me.x, me.z) > 0.05);
  const blizzardStrength = computeBlizzardStrength(snapshot.weather);
  const windShield = perfStats.windShield;
  const inLeanToShelter = Boolean(me && isInsideLeanToShelter(me.x, me.z, snapshot.structures));
  const isWindSheltered = inLeanToShelter || windShield > 0.5;
  const warmthLeftSec = Math.max(0, Math.ceil(me?.warmthLeft ?? 0));

  const previewFrostParam =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('previewFrost')
      : null;
  const computedFrostOpacity = computeFrostIntensity({
    distToHearth,
    safeRadius: safeRadiusExact,
    hearthFuel: snapshot.hearthFuel,
    isNight: snapshot.phase === 'night',
    hasTorch: me?.equippedItem === 'torch',
    isGameOver: snapshot.phase === 'gameover',
    inWater: inIcyWater,
    warmthLeft: warmthLeftSec,
    blizzardStrength,
    windShield: inLeanToShelter ? Math.max(windShield, 0.95) : windShield,
  });
  const frostOpacity =
    previewFrostParam !== null && Number.isFinite(Number(previewFrostParam))
      ? Math.max(0, Math.min(1, Number(previewFrostParam)))
      : computedFrostOpacity;

  const inColdDarkness = Boolean(
    me &&
      !me.downed &&
      snapshot.phase === 'night' &&
      distToHearth > safeRadiusExact + 1.5 &&
      me.equippedItem !== 'torch' &&
      !inLeanToShelter
  );
  const isLowFuel = snapshot.hearthFuel < 35;

  const myHpPct = me ? Math.max(0, Math.min(100, (me.hp / me.maxHp) * 100)) : 0;
  const myHungerPct = me ? Math.max(0, Math.min(100, me.hunger)) : 0;
  const isFirstPerson = cameraPreset === 'firstperson';
  const cameraLabel =
    cameraPreset === 'firstperson' ? '1-е лице' : cameraPreset === 'tactical' ? 'Огляд' : 'Близько';

  const arrowCount = me ? countItemInInventory(me.inventory, 'arrow') : 0;
  const salveCount = me ? countItemInInventory(me.inventory, 'healing_salve') : 0;
  const rationCount = me ? countItemInInventory(me.inventory, 'ration') : 0;
  const meatCount = me ? countItemInInventory(me.inventory, 'meat') : 0;
  const cookedMeatCount = me ? countItemInInventory(me.inventory, 'cooked_meat') : 0;
  const cookedBerryCount = me ? countItemInInventory(me.inventory, 'cooked_berry') : 0;
  const canHeal = Boolean(
    me &&
      (me.berries > 0 ||
        salveCount > 0 ||
        rationCount > 0 ||
        meatCount > 0 ||
        cookedMeatCount > 0 ||
        cookedBerryCount > 0)
  );
  const isCooking = Boolean(me && !me.downed && me.cookingItem);
  const cookingPct = Math.max(0, Math.min(100, Math.round((me?.cookingProgress ?? 0) * 100)));
  const cookingLabel =
    me?.cookingItem === 'meat'
      ? "Смаження м'яса..."
      : me?.cookingItem === 'berry'
        ? 'Запікання ягід...'
        : 'Готування...';
  const canCookNearHearth = Boolean(
    me &&
      !me.downed &&
      !isCooking &&
      distToHearth <= CAMPFIRE_COOK_RADIUS &&
      snapshot.hearthFuel > 4 &&
      (meatCount > 0 || me.berries > 0)
  );
  const cookPromptLabel = meatCount > 0 ? "Смажити м'ясо" : 'Запекти ягоди';

  const localEnemiesCount = snapshot.enemies.filter((en) => en.kind !== 'deer').length;

  let interactPrompt: string | null = null;
  if (me && !me.downed) {
    const nearReadyTrap = snapshot.structures.find(
      (st) => st.kind === 'trap' && st.trapHasCatch && Math.hypot(st.x - me.x, st.z - me.z) <= 3.2
    );
    const upgradeCost =
      snapshot.hearthLevel === 1
        ? { wood: 12, stone: 8, coal: 4 }
        : snapshot.hearthLevel === 2
          ? { wood: 20, stone: 14, coal: 8 }
          : null;
    const nearHearth = Math.hypot(me.x, me.z) <= 4.8;
    const canUpgradeHearth = Boolean(
      upgradeCost &&
        countItemInInventory(me.inventory, 'wood') >= upgradeCost.wood &&
        countItemInInventory(me.inventory, 'stone') >= upgradeCost.stone &&
        countItemInInventory(me.inventory, 'coal') >= upgradeCost.coal
    );
    if (nearReadyTrap) {
      interactPrompt = 'Зібрати здобич';
    } else if (nearHearth && canUpgradeHearth) {
      interactPrompt = `Покращити Ватру до рівня ${snapshot.hearthLevel + 1}`;
    }
  }

  const isDuskNow = isDuskPhase(snapshot.phase, snapshot.phaseTimeLeft, snapshot.phaseDuration);

  return (
    <>
      {/* Subtle GPU-composited icy desaturation when player is freezing strongly */}
      {frostOpacity > 0.38 && (
        <div
          aria-hidden="true"
          data-testid="frost-desaturate"
          className="fixed inset-0 z-10 pointer-events-none frost-desaturate transition-opacity duration-500 ease-out"
          style={{ opacity: Math.min(0.45, Math.max(0, (frostOpacity - 0.38) * 0.72)) }}
        />
      )}

      {/* Pure CSS Cold Frost Edge Vignette (ramps far from campfire, low hearth fuel, or blizzard) */}
      <div
        aria-hidden="true"
        data-testid="frost-vignette"
        data-frost-level={frostOpacity.toFixed(2)}
        className="fixed inset-0 z-10 pointer-events-none frost-vignette transition-opacity duration-500 ease-out"
        style={{ opacity: frostOpacity }}
      />

      {/* Soft blue edge vignette on nightfall */}
      {phaseBanner === 'night' && snapshot.phase !== 'gameover' && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-10 pointer-events-none shadow-[inset_0_0_95px_rgba(74,112,150,0.18)]"
        />
      )}

      {/* Nightfall / Dawn Atmospheric Phase Transition Banner */}
      {phaseBanner && snapshot.phase !== 'gameover' && (
        <div
          aria-live="polite"
          className="fixed inset-x-0 top-16 z-20 pointer-events-none flex justify-center px-4"
        >
          <div
            className={`px-4 py-1.5 rounded-[3px] hud-glass flex items-center gap-2.5 transition-opacity duration-300 ${
              phaseBanner === 'night'
                ? 'border-[#54718d]/70 text-[#c7d9e8]'
                : 'border-[#c4833c]/60 text-[#ecd9bf]'
            }`}
          >
            {phaseBanner === 'night' ? (
              <Moon className="w-3.5 h-3.5 text-[#c76c62] shrink-0" />
            ) : (
              <Sun className="w-3.5 h-3.5 text-[#d6974e] shrink-0" />
            )}
            <div className="text-xs sm:text-sm font-medium tracking-wide">
              {phaseBanner === 'night'
                ? `Тиха ніч ${snapshot.dayCount} · Ватра зігріває табір`
                : `Світанок · День ${snapshot.dayCount}`}
            </div>
          </div>
        </div>
      )}

      {/* Icy Water or Freezing Darkness Alert Banner */}
      {(inIcyWater || inColdDarkness) && snapshot.phase !== 'gameover' && (
        <div className="fixed inset-x-0 top-16 z-20 pointer-events-none flex justify-center px-4">
          <div className="px-3.5 py-1.5 rounded-[3px] bg-[#0f1215]/90 border border-[#6c8fa8]/55 shadow-[0_6px_20px_rgba(4,7,10,0.55)] text-xs font-medium text-[#c5dceb] flex items-center gap-2">
            <Snowflake className="w-3.5 h-3.5 text-[#90b6d1] shrink-0" />
            <span>
              {inIcyWater
                ? 'Крижана вода! Швидко вийдіть на берег, щоб не замерзнути'
                : 'За межами світла ватри — крижаний морок! Візьміть смолоскип або поверніться до вогню'}
            </span>
          </div>
        </div>
      )}

      {/* Minimalist First-Person Center Crosshair */}
      {isFirstPerson && !inventoryOpen && !mapOpen && snapshot.phase !== 'gameover' && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-10 pointer-events-none flex items-center justify-center"
        >
          <div className="relative w-5 h-5 flex items-center justify-center">
            <span
              className={`w-1 h-1 rounded-full ${
                activeTool === 'bow'
                  ? 'bg-[#d48234]'
                  : activeTool.startsWith('build_')
                    ? 'bg-[#80a87d]'
                    : 'bg-[#e4ddd2]/85'
              }`}
            />
            <span className="absolute top-0 w-px h-1.5 bg-[#e4ddd2]/55" />
            <span className="absolute bottom-0 w-px h-1.5 bg-[#e4ddd2]/55" />
            <span className="absolute left-0 h-px w-1.5 bg-[#e4ddd2]/55" />
            <span className="absolute right-0 h-px w-1.5 bg-[#e4ddd2]/55" />
          </div>
        </div>
      )}

      {/* Top-Left Compact "Dark Carpathians" Bar: Brand | Room | Time | Controls */}
      <div className="fixed top-3 left-3 z-20 flex flex-wrap items-center gap-1.5 px-2 py-1.5 hud-glass rounded-[3px] pointer-events-auto">
        {/* Brand Emblem */}
        <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-[2px] bg-[#241911]/90 border border-[#b56d2c]/45">
          <Flame className="w-3.5 h-3.5 text-[#d48234] shrink-0" />
          <span className="font-display text-sm font-bold tracking-wider text-[#ebe2d5] whitespace-nowrap">
            ВАТРА
          </span>
        </div>

        {/* Room Code */}
        <button
          type="button"
          onClick={copyRoomLink}
          className="flex items-center gap-1.5 px-2 py-1 rounded-[2px] bg-[#161b20] hover:bg-[#1f262d] border border-[#444f59]/60 text-xs font-mono-tabular text-[#c8c1b6] hover:text-[#f0e9de] transition-colors cursor-pointer whitespace-nowrap"
          title="Скопіювати посилання-запрошення"
          aria-label="Скопіювати код кімнати"
        >
          <span>{snapshot.roomId}</span>
          {copied ? (
            <Check className="w-3 h-3 text-[#7fa47b]" />
          ) : (
            <Copy className="w-3 h-3 text-[#8a949e]" />
          )}
        </button>

        <span className="w-px h-4 bg-[#3d4650]/70 mx-0.5" aria-hidden="true" />

        {/* Day / Dusk / Night Clock */}
        <div className="flex items-center gap-1.5 px-1.5 text-xs font-medium whitespace-nowrap">
          {snapshot.phase === 'night' ? (
            <Moon className="w-3.5 h-3.5 text-[#8eaac2]" />
          ) : isDuskNow ? (
            <Sunset className="w-3.5 h-3.5 text-[#cc8142]" />
          ) : (
            <Sun className="w-3.5 h-3.5 text-[#cfb284]" />
          )}
          <span
            className={
              snapshot.phase === 'night'
                ? 'text-[#a3bdd4]'
                : isDuskNow
                  ? 'text-[#dfb080]'
                  : 'text-[#e4ddd2]'
            }
          >
            {snapshot.phase === 'night'
              ? `Ніч ${snapshot.dayCount}`
              : isDuskNow
                ? `Сутінки ${snapshot.dayCount}`
                : `День ${snapshot.dayCount}`}
          </span>
          <span className="font-mono-tabular text-[#c2bbb0] text-[11px] bg-[#181d22] border border-[#3a434c]/50 px-1.5 py-0.5 rounded-[2px]">
            {formatTimer(snapshot.phaseTimeLeft)}
          </span>
        </div>

        <span className="flex items-center gap-1 px-1.5 py-0.5 rounded-[2px] bg-[#211b14]/80 border border-[#9d6d3b]/45 text-[11px] text-[#e2bd8c] whitespace-nowrap">
          <Flame className="w-3 h-3 text-[#d48234]" />
          Ватра {snapshot.hearthLevel}
        </span>

        {localEnemiesCount > 0 && (
          <>
            <span className="w-px h-4 bg-[#3d4650]/70 mx-0.5" aria-hidden="true" />
            <span className="px-1.5 py-0.5 rounded-[2px] bg-[#361c1a]/90 border border-[#8f423b]/60 text-[11px] font-mono-tabular font-semibold text-[#dfb2ac] whitespace-nowrap">
              Вороги: {localEnemiesCount}
            </span>
          </>
        )}

        <span className="w-px h-4 bg-[#3d4650]/70 mx-0.5 hidden sm:block" aria-hidden="true" />

        {/* Graphics Quality, Render Distance, Camera & Audio Controls */}
        <div className="flex items-center gap-1">
          <div
            className="flex items-center bg-[#14191e] border border-[#3d4650]/65 rounded-[2px] p-0.5"
            role="group"
            aria-label="Якість графіки"
          >
            {QUALITY_OPTIONS.map((opt) => {
              const active = graphicsQuality === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeQuality(opt.id)}
                  title={opt.title}
                  className={`px-1.5 py-0.5 text-[11px] font-medium rounded-[2px] transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-[#2a1d13] text-[#e8bf8a] border border-[#c87d34]/70'
                      : 'text-[#8e98a2] hover:text-[#e4ddd2] border border-transparent'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
          <label
            className="flex items-center gap-1.5 px-2 py-1 bg-[#14191e] border border-[#3d4650]/65 rounded-[2px] text-[11px] text-[#c2bbb0] whitespace-nowrap"
            title="Дальність промальовування (40–160 м)"
          >
            <span className="text-[#8e98a2] hidden sm:inline">Дальність</span>
            <input
              type="range"
              min={MIN_RENDER_DISTANCE}
              max={MAX_RENDER_DISTANCE}
              step={5}
              value={renderDistance}
              onChange={(e) => onChangeRenderDistance(Number(e.target.value))}
              aria-label="Дальність промальовування"
              data-testid="render-distance-slider"
              className="w-16 sm:w-20 h-1.5 accent-[#c97b32] cursor-pointer"
            />
            <span
              data-testid="render-distance-value"
              className="font-mono-tabular text-[11px] text-[#dfb98a] min-w-[30px] text-right"
            >
              {renderDistance}м
            </span>
          </label>
          <button
            type="button"
            onClick={onToggleCamera}
            className="px-2 py-1 bg-[#14191e] hover:bg-[#1e242b] border border-[#3d4650]/65 text-[#d8d0c4] rounded-[2px] text-[11px] flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
            title="Перемкнути огляд камери (V)"
          >
            <Eye className="w-3 h-3 text-[#8e98a2]" />
            <span>V · {cameraLabel}</span>
          </button>
          <button
            type="button"
            onClick={onToggleMute}
            className="p-1.5 bg-[#14191e] hover:bg-[#1e242b] border border-[#3d4650]/65 text-[#b4bec8] hover:text-[#ebe4d9] rounded-[2px] transition-colors cursor-pointer"
            title={muted ? 'Увімкнути звук' : 'Вимкнути звук'}
            aria-label={muted ? 'Увімкнути звук' : 'Вимкнути звук'}
          >
            {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
          </button>
          <label
            className="flex items-center gap-1 px-1.5 py-1 bg-[#14191e] border border-[#3d4650]/65 rounded-[2px] text-[11px] text-[#c2bbb0] whitespace-nowrap"
            title="Гучність звуку (0–150%)"
          >
            <input
              type="range"
              min={0}
              max={150}
              step={1}
              value={volume}
              onChange={(e) => onChangeVolume(Number(e.target.value))}
              aria-label="Гучність"
              data-testid="volume-slider"
              className="w-14 sm:w-16 h-1.5 accent-[#c97b32] cursor-pointer"
            />
            <span
              data-testid="volume-value"
              className="font-mono-tabular text-[11px] text-[#dfb98a] min-w-[34px] text-right"
            >
              {volume}%
            </span>
          </label>
          <button
            type="button"
            onClick={onLeave}
            className="px-2 py-1 bg-[#14191e] hover:bg-[#5e2723] border border-[#3d4650]/65 hover:border-[#9e4740] text-[#c2bbb0] hover:text-[#f5ede3] rounded-[2px] text-[11px] transition-colors cursor-pointer whitespace-nowrap"
          >
            Вийти
          </button>
        </div>
      </div>

      {/* Compact Matte Graphite FPS & WebGL Stats Overlay (Toggled by F3, OFF by default) */}
      {showPerfStats && (
        <div
          data-testid="perf-stats-overlay"
          className="fixed top-14 left-3 z-20 px-2.5 py-1.5 hud-glass rounded-[3px] pointer-events-none flex items-center gap-2.5 text-[11px] font-mono-tabular text-[#d8d0c4]"
        >
          <span className="flex items-center gap-1">
            <span className="text-[#8e98a2] font-sans">FPS</span>
            <strong
              className={
                perfStats.fps >= 50
                  ? 'text-[#84ad80]'
                  : perfStats.fps >= 30
                    ? 'text-[#d6974e]'
                    : 'text-[#c4635a]'
              }
            >
              {perfStats.fps}
            </strong>
          </span>
          <span className="w-px h-3 bg-[#3d4650]/70" aria-hidden="true" />
          <span className="flex items-center gap-1">
            <strong className="text-[#e6dfd4]">{perfStats.frameMs.toFixed(1)}</strong>
            <span className="text-[#8e98a2] font-sans">мс</span>
          </span>
          <span className="w-px h-3 bg-[#3d4650]/70" aria-hidden="true" />
          <span className="flex items-center gap-1">
            <span className="text-[#8e98a2] font-sans">Draw</span>
            <strong className="text-[#9bb8cf]">{perfStats.calls}</strong>
          </span>
          <span className="w-px h-3 bg-[#3d4650]/70" aria-hidden="true" />
          <span className="flex items-center gap-1">
            <span className="text-[#8e98a2] font-sans">Трикутн.</span>
            <strong className="text-[#d6b384]">{perfStats.triangles.toLocaleString('uk-UA')}</strong>
          </span>
        </div>
      )}

      {/* Top-Right Compact Telemetry (FPS, Ping, Weather, Wind Shelter) & Resource Strip */}
      <div className="fixed top-3 right-3 z-20 flex flex-col items-end gap-1.5 pointer-events-none">
        {/* Always-Visible Monospace FPS, Ping, Weather & Wind-Shelter Readout */}
        <div
          data-testid="hud-weather-telemetry"
          className="px-2.5 py-1 hud-glass rounded-[3px] flex items-center gap-2 text-[11px] font-mono-tabular text-[#dcd5ca]"
        >
          <span className="flex items-center gap-1" data-testid="hud-fps">
            <span className="text-[#88929c] font-sans text-[10px]">FPS</span>
            <strong
              className={
                perfStats.fps >= 50
                  ? 'text-[#84ad80]'
                  : perfStats.fps >= 30
                    ? 'text-[#d6974e]'
                    : 'text-[#c4635a]'
              }
            >
              {perfStats.fps > 0 ? perfStats.fps : '--'}
            </strong>
          </span>
          <span className="w-px h-3 bg-[#3d4650]/70" aria-hidden="true" />
          <span className="flex items-center gap-1" data-testid="hud-ping">
            <span className="text-[#88929c] font-sans text-[10px]">Ping</span>
            <strong
              className={
                pingMs <= 0
                  ? 'text-[#9aa4ae]'
                  : pingMs < 80
                    ? 'text-[#84ad80]'
                    : pingMs < 160
                      ? 'text-[#d6974e]'
                      : 'text-[#c4635a]'
              }
            >
              {pingMs > 0 ? `${pingMs}мс` : '--'}
            </strong>
          </span>
          {snapshot.weather && (
            <>
              <span className="w-px h-3 bg-[#3d4650]/70" aria-hidden="true" />
              <span className="flex items-center gap-1.5 font-sans" data-testid="hud-weather">
                {snapshot.weather.current === 'BLIZZARD' ? (
                  <Wind className="w-3.5 h-3.5 text-[#8ec1e6]" />
                ) : snapshot.weather.current === 'SNOWFALL' ? (
                  <CloudSnow className="w-3.5 h-3.5 text-[#a9c8e0]" />
                ) : snapshot.weather.current === 'OVERCAST' ? (
                  <Cloud className="w-3.5 h-3.5 text-[#9ca8b4]" />
                ) : (
                  <Sun className="w-3.5 h-3.5 text-[#d4b27d]" />
                )}
                <span className="text-[#d8d0c4] font-medium">
                  {WEATHER_LABELS_UK[snapshot.weather.current]}
                </span>
                <span className="font-mono-tabular text-[#9fb8cc]">
                  {Math.round(snapshot.weather.temperatureC)}°C
                </span>
              </span>
            </>
          )}
          {isWindSheltered && (
            <>
              <span className="w-px h-3 bg-[#3d4650]/70" aria-hidden="true" />
              <span
                data-testid="hud-wind-shelter"
                title={inLeanToShelter ? 'Курінь захищає від вітру та снігу' : 'Укриття від вітру'}
                className="flex items-center gap-1 text-[#89b590] font-sans"
              >
                <Shield className="w-3.5 h-3.5" />
                <span className="text-[10px] font-medium">
                  {inLeanToShelter ? 'Курінь' : 'Укриття'}
                </span>
              </span>
            </>
          )}
          {warmthLeftSec > 0 && (
            <>
              <span className="w-px h-3 bg-[#3d4650]/70" aria-hidden="true" />
              <span
                data-testid="hud-warmth-buff"
                title="Тепло від гарячої їжі зменшує замерзання"
                className="flex items-center gap-1 text-[#e0a25c] font-sans"
              >
                <Flame className="w-3.5 h-3.5" />
                <span className="text-[10px] font-medium font-mono-tabular">
                  Тепло · {warmthLeftSec}с
                </span>
              </span>
            </>
          )}
        </div>

        {me && (
          <div className="px-3 py-1.5 hud-glass rounded-[3px] flex items-center gap-3 text-xs font-mono-tabular text-[#dfd8cd]">
            <span className="flex items-center gap-1.5">
              <span className="text-[#8c96a0] font-sans text-[11px]">Дерево</span>
              <strong className="text-[#cfa474]">{me.wood}</strong>
            </span>
            <span className="w-px h-3.5 bg-[#3d4650]/70" aria-hidden="true" />
            <span className="flex items-center gap-1.5">
              <span className="text-[#8c96a0] font-sans text-[11px]">Камінь</span>
              <strong className="text-[#a5b5c4]">{me.stone}</strong>
            </span>
            <span className="w-px h-3.5 bg-[#3d4650]/70" aria-hidden="true" />
            <span className="flex items-center gap-1.5">
              <span className="text-[#8c96a0] font-sans text-[11px]">Ягоди</span>
              <strong className="text-[#c7756c]">{me.berries}</strong>
            </span>
            {arrowCount > 0 && (
              <>
                <span className="w-px h-3.5 bg-[#3d4650]/70" aria-hidden="true" />
                <span className="flex items-center gap-1.5">
                  <span className="text-[#8c96a0] font-sans text-[11px]">Стріли</span>
                  <strong className="text-[#d9c39e]">{arrowCount}</strong>
                </span>
              </>
            )}
          </div>
        )}

        {isFirstPerson && !pointerLocked && !inventoryOpen && !mapOpen && !chatOpen && !hintsHidden && snapshot.phase !== 'gameover' && (
          <div className="px-2.5 py-1 bg-[#0f1215]/70 border border-[#3d4650]/45 rounded-[3px] text-[10px] text-[#9ea7b0] hidden md:block">
            Клік по сцені — огляд · <strong className="text-[#d8d0c4]">G</strong> Поклик ·{' '}
            <strong className="text-[#d8d0c4]">I</strong> Інвентар ·{' '}
            <strong className="text-[#d8d0c4]">M</strong> Мапа
          </div>
        )}
      </div>

      {/* Bottom-Left Squad Roster & Collapsible Chat */}
      <div className="fixed bottom-4 left-3 z-20 flex flex-col items-start gap-2 pointer-events-auto">
        {chatOpen && (
          <div className="w-72 bg-[#0f1215]/94 border border-[#444f59]/65 rounded-[3px] shadow-[0_10px_28px_rgba(4,7,10,0.6)] p-3">
            <div className="flex items-center justify-between mb-2 pb-1.5 border-b border-[#3a434c]/60">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#b9c0c7]">
                Чат загону
              </span>
              <button
                type="button"
                onClick={() => setChatOpen(false)}
                className="text-[11px] text-[#8e98a2] hover:text-[#e4ddd2] cursor-pointer"
              >
                Закрити
              </button>
            </div>
            <div className="space-y-1 max-h-36 overflow-y-auto mb-2.5 text-xs">
              {chatMessages.length === 0 ? (
                <div className="text-[#6f7984]">Повідомлень ще немає</div>
              ) : (
                chatMessages.map((msg) => (
                  <div key={msg.id} className="leading-snug text-[#dcd5ca]">
                    <span
                      className="font-semibold mr-1.5"
                      style={{ color: resolvePlayerSkin(msg.skinId, msg.slot).accent }}
                    >
                      {msg.sender}:
                    </span>
                    <span>{msg.text}</span>
                  </div>
                ))
              )}
            </div>
            <form onSubmit={handleChatSubmit} className="flex gap-1.5">
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Написати..."
                className="flex-1 px-2.5 py-1.5 text-xs bg-[#171c21] border border-[#3d4650]/70 rounded-[2px] text-[#e4ddd2] focus:outline-none focus:border-[#c87d34]"
              />
              <button
                type="submit"
                aria-label="Надіслати повідомлення"
                className="px-2.5 py-1.5 bg-[#c4752e] text-[#110d0a] rounded-[2px] hover:bg-[#d6863c] transition-colors cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </form>
          </div>
        )}

        {/* Dark Carpathians Squad Roster */}
        <div className="hud-glass rounded-[3px] px-3 py-2 space-y-1 min-w-[148px] hidden sm:block">
          {snapshot.players.map((pl) => (
            <div key={pl.id} className="flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className="w-2 h-2 rounded-[1px] shrink-0"
                  style={{
                    backgroundColor: pl.downed
                      ? '#a84840'
                      : resolvePlayerSkin(pl.skinId, pl.slot).accent,
                  }}
                />
                <span
                  className={`truncate max-w-[96px] font-medium ${
                    pl.downed ? 'text-[#b86760] line-through' : 'text-[#e2dbd0]'
                  }`}
                >
                  {pl.name}
                </span>
              </div>
              <span className="font-mono-tabular text-[11px] text-[#adb6bf] shrink-0">
                {pl.downed ? 'Впав' : `${Math.round(pl.hp)}`}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Contextual [E] / [R] Interaction & Campfire Cooking Progress Above Hotbar */}
      {!inventoryOpen && !mapOpen && snapshot.phase !== 'gameover' && (isCooking || interactPrompt || canCookNearHearth) && (
        <div className="fixed bottom-28 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-2 pointer-events-auto">
          {isCooking ? (
            <div
              data-testid="cooking-progress"
              className="w-60 px-3.5 py-2 rounded-[3px] bg-[#0f1215]/92 border border-[#d68c3e]/75 shadow-[0_6px_22px_rgba(4,7,10,0.65)]"
            >
              <div className="flex items-center justify-between text-[11px] font-semibold text-[#f1e6d6] mb-1.5">
                <span className="flex items-center gap-1.5">
                  <Flame className="w-3.5 h-3.5 text-[#e6923c]" />
                  <span>{cookingLabel}</span>
                </span>
                <span className="font-mono-tabular text-[#e0aa6d]">{cookingPct}%</span>
              </div>
              <div className="h-1.5 bg-[#20252a] rounded-[2px] overflow-hidden">
                <div
                  className="h-full bg-[#d68536] transition-[width] duration-150 ease-linear"
                  style={{ width: `${cookingPct}%` }}
                />
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              {interactPrompt && (
                <button
                  type="button"
                  onClick={onEat}
                  className="px-4 py-1.5 rounded-[3px] bg-[#0f1215]/92 border border-[#c87d34]/70 shadow-[0_6px_20px_rgba(4,7,10,0.6)] text-xs font-semibold text-[#ece4d8] flex items-center gap-2 hover:bg-[#1a1f24] transition-colors cursor-pointer"
                >
                  <DoorOpen className="w-3.5 h-3.5 text-[#d6924a]" />
                  <span>[E] {interactPrompt}</span>
                </button>
              )}
              {canCookNearHearth && (
                <button
                  type="button"
                  data-testid="cook-prompt-btn"
                  onClick={onCook}
                  className="px-4 py-1.5 rounded-[3px] bg-[#0f1215]/92 border border-[#d68c3e]/75 shadow-[0_6px_20px_rgba(4,7,10,0.6)] text-xs font-semibold text-[#f0e5d5] flex items-center gap-2 hover:bg-[#231910] transition-colors cursor-pointer"
                >
                  <Flame className="w-3.5 h-3.5 text-[#e6923c]" />
                  <span>[R] {cookPromptLabel}</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Bottom-Center 10-Slot "Dark Carpathians" Hotbar + Compact Low-Noise Hints */}
      <div
        data-testid="hotbar-dock"
        data-hints-hidden={hintsHidden ? 'true' : 'false'}
        className="fixed bottom-4 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-1 pointer-events-auto"
      >
        {/* Ultra-Compact Semi-Transparent Action Hints Row (hideable via H) */}
        {!hintsHidden && (
          <div
            data-testid="hotbar-hints"
            className="flex items-center gap-0.5 px-1 py-0.5 rounded-[3px] bg-[#0f1215]/70 border border-[#3a434c]/45 opacity-80 hover:opacity-100 transition-opacity"
          >
            <button
              type="button"
              onClick={onStoke}
              disabled={!me || me.wood < HEARTH_FUEL_COST_WOOD}
              title="Підійти до вогнища і додати дров (2 Дерева)"
              className="px-1.5 py-0.5 rounded-[2px] hover:bg-[#2a1d13]/85 disabled:opacity-35 text-[10px] font-medium text-[#d8a066] flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Flame className="w-2.5 h-2.5" />
              <span>F · Дрова</span>
            </button>

            <span className="w-px h-2.5 bg-[#3a434c]/55" aria-hidden="true" />

            <button
              type="button"
              onClick={onEat}
              disabled={!canHeal && !interactPrompt}
              title="Взаємодіяти або використати мазь / ягоди (E)"
              className="px-1.5 py-0.5 rounded-[2px] hover:bg-[#1e2920]/85 disabled:opacity-35 text-[10px] font-medium text-[#a3ba9e] flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Utensils className="w-2.5 h-2.5" />
              <span>
                E ·{' '}
                {interactPrompt
                  ? interactPrompt
                  : cookedMeatCount > 0
                    ? `Смаж. м'ясо (${cookedMeatCount})`
                    : cookedBerryCount > 0
                      ? `Печ. ягоди (${cookedBerryCount})`
                      : salveCount > 0
                        ? `Мазь (${salveCount})`
                        : rationCount > 0
                          ? `Сухпайок (${rationCount})`
                          : 'Ягода'}
              </span>
            </button>

            <span className="w-px h-2.5 bg-[#3a434c]/55" aria-hidden="true" />

            <button
              type="button"
              onClick={onToggleInventory}
              className={`px-1.5 py-0.5 rounded-[2px] text-[10px] font-medium flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                inventoryOpen
                  ? 'bg-[#2a1d13] text-[#eab97e]'
                  : 'hover:bg-[#1d2329] text-[#bfc6ce]'
              }`}
              title="Відкрити інвентар та крафт (I або Tab)"
            >
              <Package className="w-2.5 h-2.5" />
              <span>I · Інвентар</span>
            </button>

            <span className="w-px h-2.5 bg-[#3a434c]/55" aria-hidden="true" />

            <button
              type="button"
              onClick={onToggleMap}
              className={`px-1.5 py-0.5 rounded-[2px] text-[10px] font-medium flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap ${
                mapOpen
                  ? 'bg-[#2a1d13] text-[#eab97e]'
                  : 'hover:bg-[#1d2329] text-[#bfc6ce]'
              }`}
              title="Відкрити мапу світу (M)"
            >
              <MapIcon className="w-2.5 h-2.5" />
              <span>M · Мапа</span>
            </button>

            <span className="w-px h-2.5 bg-[#3a434c]/55" aria-hidden="true" />

            <span
              className="px-1.5 py-0.5 text-[10px] font-medium text-[#9fb2c2] whitespace-nowrap"
              title="Акустичний поклик у заметілі (G)"
            >
              G · Поклик
            </span>

            <span className="w-px h-2.5 bg-[#3a434c]/55" aria-hidden="true" />

            <button
              type="button"
              onClick={() => setChatOpen((p) => !p)}
              className={`px-1.5 py-0.5 rounded-[2px] text-[10px] transition-colors cursor-pointer flex items-center gap-1 ${
                chatOpen
                  ? 'bg-[#2a1d13] text-[#eab97e]'
                  : 'hover:bg-[#1d2329] text-[#9aa4ae]'
              }`}
              title="Чат загону (Enter)"
              aria-label="Чат загону"
            >
              <MessageSquare className="w-2.5 h-2.5" />
            </button>

            <button
              type="button"
              onClick={() => setHintsHidden(true)}
              className="px-1.5 py-0.5 rounded-[2px] hover:bg-[#1d2329] text-[10px] text-[#7f8994] hover:text-[#d8d0c4] flex items-center gap-0.5 transition-colors cursor-pointer"
              title="Сховати підказки клавіш (H)"
              aria-label="Сховати підказки клавіш"
            >
              <EyeOff className="w-2.5 h-2.5" />
              <span>H</span>
            </button>
          </div>
        )}

        {/* 10-Slot Matte Charred-Graphite Hotbar (Keys 1–9, 0 + Mouse Wheel) */}
        <div
          data-testid="hotbar-slots"
          className="flex items-center gap-1 hud-glass p-1 rounded-[3px]"
        >
          {Array.from({ length: HOTBAR_SIZE }, (_, idx) => {
            const slotData = me?.inventory?.[idx] ?? null;
            const def = slotData ? ITEMS[slotData.itemId] : null;
            const active = me?.activeSlot === idx;
            const keyLabel = getHotbarKeyLabel(idx);
            return (
              <button
                key={idx}
                type="button"
                data-testid={`hotbar-slot-${idx}`}
                onClick={() => onSelectSlot(idx)}
                title={def ? `${def.name} (${def.categoryLabel})` : `Порожня комірка [${keyLabel}]`}
                aria-label={def ? `${def.name}, слот ${keyLabel}` : `Порожній слот ${keyLabel}`}
                aria-pressed={active}
                className={`relative w-10 h-10 sm:w-12 sm:h-12 rounded-[2px] border flex items-center justify-center transition-all duration-150 cursor-pointer select-none ${
                  active
                    ? 'bg-[#221710]/95 border-[#d48234] text-[#f4ebe0] shadow-[0_0_14px_rgba(212,130,52,0.34),inset_0_0_9px_rgba(212,130,52,0.2)]'
                    : 'bg-[#12161a]/92 border-[#39424b]/80 hover:bg-[#1a2026] hover:border-[#5b6773] text-[#d6cfc4]'
                }`}
              >
                <span
                  className={`absolute top-0.5 left-1 text-[9px] font-mono-tabular leading-none ${
                    active ? 'text-[#e8ad6a] font-bold' : 'text-[#7e8892]'
                  }`}
                >
                  {keyLabel}
                </span>

                {slotData && def ? (
                  <>
                    <ItemIcon itemId={slotData.itemId} className="w-5 h-5 sm:w-6 sm:h-6" />
                    {slotData.count > 1 && (
                      <span className="absolute bottom-0.5 right-1 text-[10px] font-bold font-mono-tabular text-[#ece4d8] leading-none drop-shadow-[0_1px_2px_rgba(0,0,0,0.92)]">
                        {slotData.count}
                      </span>
                    )}
                  </>
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      {/* Bottom-Right "Dark Carpathians" Vitals Block */}
      <div className="fixed bottom-4 right-3 z-20 w-48 sm:w-56 hud-glass rounded-[3px] p-2.5 space-y-2 pointer-events-none">
        {me && (
          <>
            {/* Health Bar */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <div className="flex items-center gap-1.5 font-medium text-[#d8d0c4]">
                  <Heart
                    className={`w-3.5 h-3.5 shrink-0 ${
                      myHpPct < 30 ? 'text-[#c25b52]' : 'text-[#799974]'
                    }`}
                  />
                  <span>Здоров’я</span>
                </div>
                <span className="font-mono-tabular font-semibold text-[#e6dfd4]">
                  {Math.round(me.hp)}
                </span>
              </div>
              <div className="h-1.5 w-full rounded-[1px] bg-[#161b20] border border-[#3a434c]/60 overflow-hidden">
                <div
                  className={`h-full transition-[width] duration-300 ease-out ${
                    myHpPct < 30
                      ? 'bg-gradient-to-r from-[#7c2b26] via-[#a64239] to-[#c76452]'
                      : 'bg-gradient-to-r from-[#3b573b] via-[#597c56] to-[#7fa17a]'
                  }`}
                  style={{ width: `${myHpPct}%` }}
                />
              </div>
            </div>

            {/* Satiety / Hunger Bar */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]">
                <div className="flex items-center gap-1.5 font-medium text-[#d8d0c4]">
                  <Utensils className="w-3.5 h-3.5 text-[#c79a5b] shrink-0" />
                  <span>Ситість</span>
                </div>
                <span className="font-mono-tabular font-semibold text-[#e6dfd4]">
                  {Math.round(me.hunger)}%
                </span>
              </div>
              <div className="h-1.5 w-full rounded-[1px] bg-[#161b20] border border-[#3a434c]/60 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-[#7c582b] via-[#ab7c3f] to-[#cda161] transition-[width] duration-300 ease-out"
                  style={{ width: `${myHungerPct}%` }}
                />
              </div>
            </div>
          </>
        )}

        {/* Hearth HP & Fuel Bar */}
        <div className="space-y-1 pt-1 border-t border-[#3a434c]/55">
          <div className="flex items-center justify-between text-[11px]">
            <div className="flex items-center gap-1.5 font-medium text-[#d8d0c4]">
              <Flame
                className={`w-3.5 h-3.5 shrink-0 ${
                  isLowFuel ? 'text-[#87aac4]' : 'text-[#d48234]'
                }`}
              />
              <span>Ватра · {safeLightRadius}м</span>
            </div>
            <span
              className={`font-mono-tabular font-semibold ${
                isLowFuel ? 'text-[#a5c4db]' : 'text-[#e3b884]'
              }`}
            >
              {snapshot.hearthHp} · {Math.round(hearthFuelPct)}%
            </span>
          </div>
          <div className="space-y-1">
            <div className="h-1.5 w-full rounded-[1px] bg-[#161b20] border border-[#3a434c]/60 overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-[#7d2e1e] via-[#b85826] to-[#d98a3b] transition-[width] duration-300 ease-out"
                style={{ width: `${hearthHpPct}%` }}
              />
            </div>
            <div className="h-1 w-full rounded-[1px] bg-[#161b20] overflow-hidden">
              <div
                className={`h-full transition-[width] duration-300 ease-out ${
                  isLowFuel
                    ? 'bg-gradient-to-r from-[#4a7494] to-[#8db5d1]'
                    : 'bg-gradient-to-r from-[#a65c21] to-[#dea154]'
                }`}
                style={{ width: `${hearthFuelPct}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Game Over Overlay */}
      {snapshot.phase === 'gameover' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#090b0d]/88 p-6">
          <div className="w-full max-w-md bg-[#0f1215] border border-[#4a5560]/70 rounded-[3px] shadow-[0_20px_50px_rgba(2,6,10,0.75)] p-7 text-center space-y-5">
            <div>
              <h2 className="font-display text-3xl font-bold text-[#ece4d8] mb-1.5 tracking-wider">
                ВАТРА ЗГАСЛА
              </h2>
              <p className="text-sm text-[#a6afb8]">
                Карпатська зима поглинула табір на {snapshot.dayCount}-й день.
              </p>
            </div>

            <div className="grid grid-cols-3 gap-3 py-4 border-y border-[#3a434c]/60 text-xs">
              <div>
                <div className="text-[#8a949e] mb-1">Днів прожито</div>
                <div className="font-mono-tabular text-xl font-bold text-[#e6dfd4]">{snapshot.dayCount}</div>
              </div>
              <div>
                <div className="text-[#8a949e] mb-1">Ворогів</div>
                <div className="font-mono-tabular text-xl font-bold text-[#d48234]">{snapshot.totalKills}</div>
              </div>
              <div>
                <div className="text-[#8a949e] mb-1">Споруд</div>
                <div className="font-mono-tabular text-xl font-bold text-[#88a883]">{snapshot.structures.length}</div>
              </div>
            </div>

            <div className="flex gap-3 justify-center">
              <button
                type="button"
                onClick={onRestart}
                className="px-5 py-2.5 text-sm font-semibold bg-[#c4752e] hover:bg-[#d6853c] text-[#110d0a] rounded-[2px] flex items-center gap-2 transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Почати заново</span>
              </button>
              <button
                type="button"
                onClick={onLeave}
                className="px-4 py-2.5 text-sm font-medium bg-[#181d22] hover:bg-[#222930] text-[#d8d0c4] border border-[#444f59]/65 rounded-[2px] transition-colors cursor-pointer"
              >
                До лобі
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
});
