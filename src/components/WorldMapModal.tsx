import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Compass,
  Flame,
  LocateFixed,
  MapPin,
  Minus,
  Mountain,
  Plus,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import {
  CHUNK_SIZE,
  MAP_CELL_SIZE,
  MAP_REVEAL_RADIUS,
  PLAYER_COLORS,
  WORLD_RADIUS,
  biomeAt,
  groundHeightAt,
  pathWeightAt,
  waterDepthAt,
  type GameSnapshot,
  type ResourceNodeState,
  type WaypointKind,
} from '../shared/gameTypes';

interface WorldMapModalProps {
  snapshot: GameSnapshot;
  localPlayerId: string;
  discoveredResourcesRef: React.MutableRefObject<Map<string, ResourceNodeState>>;
  onClose: () => void;
  onAddWaypoint: (x: number, z: number, kind: WaypointKind, label: string) => void;
  onRemoveWaypoint: (id: string) => void;
}

const TILE_PX = 44; // 2px per meter for CHUNK_SIZE = 22

const WAYPOINT_PRESETS: {
  kind: WaypointKind;
  label: string;
  color: string;
}[] = [
  { kind: 'pin', label: 'Мітка', color: '#fbbf24' },
  { kind: 'resource', label: 'Ресурси', color: '#4ade80' },
  { kind: 'danger', label: 'Небезпека', color: '#f87171' },
];

function getTerrainRgb(wx: number, wz: number): [number, number, number] {
  const dist = Math.hypot(wx, wz);
  const biome = biomeAt(wx, wz);
  const h = groundHeightAt(wx, wz);
  const hx = groundHeightAt(wx + 1.2, wz) - groundHeightAt(wx - 1.2, wz);
  const hz = groundHeightAt(wx, wz + 1.2) - groundHeightAt(wx, wz - 1.2);
  const shade = Math.max(-20, Math.min(20, (-hx - hz) * 14));

  // Crisp glacier-turquoise winter lakes
  const wDepth = waterDepthAt(wx, wz);
  if (wDepth > 0.01) {
    const t = Math.min(1, wDepth / 0.85);
    const wr = Math.round(92 * (1 - t) + 26 * t);
    const wg = Math.round(192 * (1 - t) + 106 * t);
    const wb = Math.round(218 * (1 - t) + 136 * t);
    return [wr, wg, wb];
  }

  // Crisp snow valley tones transitioning to dark granite ridge past WORLD_RADIUS
  let r = 166;
  let g = 186;
  let b = 204;
  if (dist > WORLD_RADIUS - 1) {
    r = 66;
    g = 76;
    b = 90;
  } else if (biome === 'clearing') {
    r = 122;
    g = 112;
    b = 102;
  } else if (biome === 'pine_forest') {
    r = 148;
    g = 172;
    b = 192;
  } else if (biome === 'rocky_highland') {
    r = 112;
    g = 124;
    b = 138;
  } else if (biome === 'meadow_ruins') {
    r = 134;
    g = 158;
    b = 176;
  } else if (biome === 'hostile_camp') {
    // Keep underlying terrain natural snow-slate (soft circular danger aura is drawn smoothly over it)
    r = 142;
    g = 154;
    b = 168;
  }

  // Topographic contour rings every ~0.9m of elevation
  const contourPhase = Math.abs((h * 1.12) % 1);
  if (contourPhase < 0.085) {
    r -= 14;
    g -= 14;
    b -= 12;
  }

  // Packed winter dirt paths radiating from the Bonfire
  const path = pathWeightAt(wx, wz);
  if (path > 0.24) {
    const t = Math.min(1, (path - 0.24) * 1.5);
    r = Math.round(r + (120 - r) * t);
    g = Math.round(g + (98 - g) * t);
    b = Math.round(b + (76 - b) * t);
  }

  return [
    Math.max(16, Math.min(228, r + shade)),
    Math.max(18, Math.min(232, g + shade)),
    Math.max(22, Math.min(238, b + shade)),
  ];
}

export const WorldMapModal: React.FC<WorldMapModalProps> = ({
  snapshot,
  localPlayerId,
  discoveredResourcesRef,
  onClose,
  onAddWaypoint,
  onRemoveWaypoint,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const terrainTilesRef = useRef<Map<string, HTMLCanvasElement>>(new Map());
  const fogCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const me = useMemo(
    () => snapshot.players.find((p) => p.id === localPlayerId) ?? snapshot.players[0] ?? null,
    [snapshot.players, localPlayerId]
  );

  // Camera state (world center X/Z and pixels-per-meter zoom)
  const viewRef = useRef<{ cx: number; cz: number; zoom: number }>({
    cx: me ? me.x : 0,
    cz: me ? me.z : 0,
    zoom: 4.5,
  });
  const [zoomReadout, setZoomReadout] = useState(4.5);
  const [cursorWorld, setCursorWorld] = useState<{ x: number; z: number }>({
    x: me ? me.x : 0,
    z: me ? me.z : 0,
  });
  const [waypointMode, setWaypointMode] = useState(false);
  const [activeKind, setActiveKind] = useState<WaypointKind>('pin');
  const [customLabel, setCustomLabel] = useState('');

  // Drag tracking
  const dragRef = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
    dist: number;
  }>({
    active: false,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
    dist: 0,
  });

  // Lookup set for fast Fog-of-War tests
  const exploredSet = useMemo(() => new Set(snapshot.exploredCells), [snapshot.exploredCells]);

  const isWorldPointExplored = useCallback(
    (wx: number, wz: number) => {
      const gx = Math.floor(wx / MAP_CELL_SIZE);
      const gz = Math.floor(wz / MAP_CELL_SIZE);
      if (exploredSet.has(`${gx},${gz}`)) return true;
      for (const pl of snapshot.players) {
        if (Math.hypot(pl.x - wx, pl.z - wz) <= MAP_REVEAL_RADIUS) return true;
      }
      return false;
    },
    [exploredSet, snapshot.players]
  );

  // Cache explored resource nodes permanently for the session
  useEffect(() => {
    for (const res of snapshot.resources) {
      if (res.respawnAt === 0 && isWorldPointExplored(res.x, res.z)) {
        discoveredResourcesRef.current.set(res.id, res);
      }
    }
  }, [snapshot.resources, isWorldPointExplored, discoveredResourcesRef]);

  const getOrBuildTerrainTile = useCallback((cx: number, cz: number): HTMLCanvasElement => {
    const key = `${cx},${cz}`;
    const existing = terrainTilesRef.current.get(key);
    if (existing) return existing;

    const tile = document.createElement('canvas');
    tile.width = TILE_PX;
    tile.height = TILE_PX;
    const ctx = tile.getContext('2d');
    if (ctx) {
      const img = ctx.createImageData(TILE_PX, TILE_PX);
      const data = img.data;
      const startX = (cx - 0.5) * CHUNK_SIZE;
      const startZ = (cz - 0.5) * CHUNK_SIZE;
      const step = CHUNK_SIZE / TILE_PX;

      for (let py = 0; py < TILE_PX; py++) {
        const wz = startZ + (py + 0.5) * step;
        for (let px = 0; px < TILE_PX; px++) {
          const wx = startX + (px + 0.5) * step;
          const [r, g, b] = getTerrainRgb(wx, wz);
          const idx = (py * TILE_PX + px) * 4;
          data[idx] = r;
          data[idx + 1] = g;
          data[idx + 2] = b;
          data[idx + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
    }
    terrainTilesRef.current.set(key, tile);
    return tile;
  }, []);

  const screenToWorld = useCallback((sx: number, sy: number, width: number, height: number) => {
    const { cx, cz, zoom } = viewRef.current;
    return {
      x: cx + (sx - width / 2) / zoom,
      z: cz + (sy - height / 2) / zoom,
    };
  }, []);

  const worldToScreen = useCallback((wx: number, wz: number, width: number, height: number) => {
    const { cx, cz, zoom } = viewRef.current;
    return {
      sx: width / 2 + (wx - cx) * zoom,
      sy: height / 2 + (wz - cz) * zoom,
    };
  }, []);

  const renderMap = useCallback(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const width = container.clientWidth;
    const height = container.clientHeight;
    if (width <= 0 || height <= 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);

    // Base slate void
    ctx.fillStyle = '#070a0e';
    ctx.fillRect(0, 0, width, height);

    const { cx, cz, zoom } = viewRef.current;
    const halfW = width / 2 / zoom;
    const halfH = height / 2 / zoom;
    const minWX = cx - halfW;
    const maxWX = cx + halfW;
    const minWZ = cz - halfH;
    const maxWZ = cz + halfH;

    // 1. Render Terrain Chunks visible inside viewport (only chunks touching explored cells)
    const minChunkX = Math.floor((minWX + CHUNK_SIZE * 0.5) / CHUNK_SIZE);
    const maxChunkX = Math.floor((maxWX + CHUNK_SIZE * 0.5) / CHUNK_SIZE);
    const minChunkZ = Math.floor((minWZ + CHUNK_SIZE * 0.5) / CHUNK_SIZE);
    const maxChunkZ = Math.floor((maxWZ + CHUNK_SIZE * 0.5) / CHUNK_SIZE);

    ctx.imageSmoothingEnabled = true;
    for (let chX = minChunkX; chX <= maxChunkX; chX++) {
      for (let chZ = minChunkZ; chZ <= maxChunkZ; chZ++) {
        const tile = getOrBuildTerrainTile(chX, chZ);
        const worldLeft = (chX - 0.5) * CHUNK_SIZE;
        const worldTop = (chZ - 0.5) * CHUNK_SIZE;
        const { sx, sy } = worldToScreen(worldLeft, worldTop, width, height);
        const sizePx = CHUNK_SIZE * zoom;
        ctx.drawImage(tile, sx, sy, sizePx + 0.75, sizePx + 0.75);
      }
    }

    // 2. Render Discovered Forests, Rocks & Berry Bushes on the terrain
    discoveredResourcesRef.current.forEach((res) => {
      if (res.x < minWX - 8 || res.x > maxWX + 8 || res.z < minWZ - 8 || res.z > maxWZ + 8) return;
      if (!isWorldPointExplored(res.x, res.z)) return;
      const { sx, sy } = worldToScreen(res.x, res.z, width, height);
      if (res.kind === 'tree') {
        const r = Math.max(1.8, zoom * 0.78);
        ctx.fillStyle = '#172b1f';
        ctx.beginPath();
        ctx.arc(sx, sy, r + 0.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#2c5439';
        ctx.beginPath();
        ctx.arc(sx, sy, r * 0.72, 0, Math.PI * 2);
        ctx.fill();
      } else if (res.kind === 'rock') {
        const r = Math.max(2.0, zoom * 0.75);
        ctx.fillStyle = '#6c7785';
        ctx.fillRect(sx - r * 0.75, sy - r * 0.65, r * 1.5, r * 1.3);
        ctx.fillStyle = '#94a3b8';
        ctx.fillRect(sx - r * 0.45, sy - r * 0.45, r * 0.7, r * 0.6);
      } else if (res.kind === 'berry') {
        const r = Math.max(1.5, zoom * 0.42);
        ctx.fillStyle = '#be123c';
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
      } else if (res.kind === 'charred_stump') {
        const r = Math.max(2.2, zoom * 0.52);
        ctx.fillStyle = '#d97706';
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
      }
    });

    // 3. Apply Smooth Fog-of-War Mask over unexplored regions
    let fogCanvas = fogCanvasRef.current;
    if (!fogCanvas) {
      fogCanvas = document.createElement('canvas');
      fogCanvasRef.current = fogCanvas;
    }
    if (fogCanvas.width !== Math.floor(width) || fogCanvas.height !== Math.floor(height)) {
      fogCanvas.width = Math.max(1, Math.floor(width));
      fogCanvas.height = Math.max(1, Math.floor(height));
    }
    const fCtx = fogCanvas.getContext('2d');
    if (fCtx) {
      fCtx.globalCompositeOperation = 'source-over';
      fCtx.fillStyle = 'rgba(7, 10, 14, 0.985)';
      fCtx.fillRect(0, 0, fogCanvas.width, fogCanvas.height);

      // Subtle faint cartographic grid on shrouded fog
      fCtx.strokeStyle = 'rgba(148, 163, 184, 0.055)';
      fCtx.lineWidth = 1;
      const gridStep = CHUNK_SIZE;
      const gxStart = Math.floor(minWX / gridStep) * gridStep;
      const gzStart = Math.floor(minWZ / gridStep) * gridStep;
      fCtx.beginPath();
      for (let gx = gxStart; gx <= maxWX; gx += gridStep) {
        const { sx } = worldToScreen(gx, cz, width, height);
        fCtx.moveTo(sx, 0);
        fCtx.lineTo(sx, fogCanvas.height);
      }
      for (let gz = gzStart; gz <= maxWZ; gz += gridStep) {
        const { sy } = worldToScreen(cx, gz, width, height);
        fCtx.moveTo(0, sy);
        fCtx.lineTo(fogCanvas.width, sy);
      }
      fCtx.stroke();

      // Carve out explored cells + player reveal circles with soft misty falloff
      fCtx.globalCompositeOperation = 'destination-out';
      const cellRevealRadiusPx = Math.max(10, MAP_CELL_SIZE * 1.15 * zoom);

      for (const cellKey of snapshot.exploredCells) {
        const [gxStr, gzStr] = cellKey.split(',');
        const wx = (Number(gxStr) + 0.5) * MAP_CELL_SIZE;
        const wz = (Number(gzStr) + 0.5) * MAP_CELL_SIZE;
        if (
          wx < minWX - MAP_CELL_SIZE * 2 ||
          wx > maxWX + MAP_CELL_SIZE * 2 ||
          wz < minWZ - MAP_CELL_SIZE * 2 ||
          wz > maxWZ + MAP_CELL_SIZE * 2
        ) {
          continue;
        }
        const { sx, sy } = worldToScreen(wx, wz, width, height);
        const grad = fCtx.createRadialGradient(sx, sy, cellRevealRadiusPx * 0.45, sx, sy, cellRevealRadiusPx);
        grad.addColorStop(0, 'rgba(0,0,0,1)');
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        fCtx.fillStyle = grad;
        fCtx.beginPath();
        fCtx.arc(sx, sy, cellRevealRadiusPx, 0, Math.PI * 2);
        fCtx.fill();
      }

      const playerRevealPx = MAP_REVEAL_RADIUS * zoom;
      for (const pl of snapshot.players) {
        const { sx, sy } = worldToScreen(pl.x, pl.z, width, height);
        const grad = fCtx.createRadialGradient(sx, sy, playerRevealPx * 0.65, sx, sy, playerRevealPx);
        grad.addColorStop(0, 'rgba(0,0,0,1)');
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        fCtx.fillStyle = grad;
        fCtx.beginPath();
        fCtx.arc(sx, sy, playerRevealPx, 0, Math.PI * 2);
        fCtx.fill();
      }

      ctx.drawImage(fogCanvas, 0, 0, width, height);
    }

    // 5. Draw Built Structures (Palisades, Defense Towers, Healing Tents)
    for (const st of snapshot.structures) {
      const { sx, sy } = worldToScreen(st.x, st.z, width, height);
      if (sx < -30 || sx > width + 30 || sy < -30 || sy > height + 30) continue;

      if (st.kind === 'wall') {
        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(-st.rotY);
        ctx.fillStyle = '#a16207';
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 1.4;
        ctx.fillRect(-6, -3, 12, 6);
        ctx.strokeRect(-6, -3, 12, 6);
        ctx.restore();
      } else if (st.kind === 'tower') {
        ctx.fillStyle = '#1f160c';
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(sx, sy - 8);
        ctx.lineTo(sx + 7, sy + 6);
        ctx.lineTo(sx - 7, sy + 6);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        if (zoom >= 3.2) {
          ctx.font = '600 10px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = '#fde68a';
          ctx.fillText('Вежа', sx, sy + 17);
        }
      } else if (st.kind === 'tent') {
        ctx.fillStyle = '#0d1f18';
        ctx.strokeStyle = '#34d399';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(sx, sy - 7);
        ctx.lineTo(sx + 8, sy + 6);
        ctx.lineTo(sx - 8, sy + 6);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        if (zoom >= 3.2) {
          ctx.font = '600 10px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = '#a7f3d0';
          ctx.fillText('Намет', sx, sy + 17);
        }
      } else if (st.kind === 'trap') {
        ctx.fillStyle = st.trapHasCatch ? '#2a1a0e' : '#181c20';
        ctx.strokeStyle = st.trapHasCatch ? '#f59e0b' : '#94a3b8';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.arc(sx, sy, 5.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        if (zoom >= 3.2) {
          ctx.font = '600 10px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = st.trapHasCatch ? '#fde68a' : '#cbd5e1';
          ctx.fillText(st.trapHasCatch ? 'Пастка!' : 'Пастка', sx, sy + 15);
        }
      } else if (st.kind === 'shelter') {
        ctx.fillStyle = '#142419';
        ctx.strokeStyle = '#6da87a';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(sx - 8, sy + 5);
        ctx.lineTo(sx, sy - 7);
        ctx.lineTo(sx + 8, sy + 5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        if (zoom >= 3.2) {
          ctx.font = '600 10px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = '#bbf7d0';
          ctx.fillText('Курінь', sx, sy + 16);
        }
      }
    }

    // 6. Main Bonfire ("Вогнище") Marker at (0, 0)
    {
      const { sx, sy } = worldToScreen(0, 0, width, height);
      const glow = ctx.createRadialGradient(sx, sy, 3, sx, sy, 22);
      glow.addColorStop(0, 'rgba(255, 132, 43, 0.55)');
      glow.addColorStop(1, 'rgba(255, 132, 43, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(sx, sy, 22, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#29150b';
      ctx.strokeStyle = '#ff8a2b';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(sx, sy, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Flame inner diamond
      ctx.fillStyle = '#ffd166';
      ctx.beginPath();
      ctx.moveTo(sx, sy - 6);
      ctx.lineTo(sx + 4.5, sy + 1.5);
      ctx.lineTo(sx, sy + 5.5);
      ctx.lineTo(sx - 4.5, sy + 1.5);
      ctx.closePath();
      ctx.fill();

      ctx.font = '700 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#fed7aa';
      ctx.fillText('Вогнище', sx, sy + 23);

      // Valley Boundary Ridge Perimeter Circle (WORLD_RADIUS)
      const borderPx = WORLD_RADIUS * zoom;
      ctx.save();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.38)';
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.arc(sx, sy, borderPx, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 7. Custom Player Waypoints
    for (const wp of snapshot.waypoints) {
      const { sx, sy } = worldToScreen(wp.x, wp.z, width, height);
      const preset = WAYPOINT_PRESETS.find((p) => p.kind === wp.kind) ?? WAYPOINT_PRESETS[0];

      ctx.fillStyle = '#0e1318';
      ctx.strokeStyle = preset.color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(sx, sy + 11);
      ctx.lineTo(sx - 7, sy - 2);
      ctx.arc(sx, sy - 3, 7, Math.PI, 0, false);
      ctx.lineTo(sx, sy + 11);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = preset.color;
      ctx.beginPath();
      ctx.arc(sx, sy - 3, 2.8, 0, Math.PI * 2);
      ctx.fill();

      ctx.font = '600 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = preset.color;
      ctx.fillText(wp.label, sx, sy + 23);
    }

    // 8. Real-Time Player Directional Arrows
    for (const pl of snapshot.players) {
      const { sx, sy } = worldToScreen(pl.x, pl.z, width, height);
      const color = PLAYER_COLORS[pl.slot % PLAYER_COLORS.length];
      const isMe = pl.id === localPlayerId;
      // Forward vector in world XZ is (sin(rotY), cos(rotY))
      const angle = Math.atan2(Math.cos(pl.rotY), Math.sin(pl.rotY));

      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(angle);

      ctx.fillStyle = pl.downed ? '#ef4444' : color;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = isMe ? 2.2 : 1.4;
      ctx.beginPath();
      ctx.moveTo(11, 0);
      ctx.lineTo(-8, -6.5);
      ctx.lineTo(-4.5, 0);
      ctx.lineTo(-8, 6.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();

      ctx.font = isMe ? '700 11px sans-serif' : '600 10px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = isMe ? '#ffffff' : '#cbd5e1';
      const labelSuffix = isMe ? ' (Ви)' : '';
      ctx.fillText(`${pl.name}${labelSuffix}`, sx, sy - 14);
    }

    ctx.restore();
  }, [
    snapshot.exploredCells,
    snapshot.players,
    snapshot.structures,
    snapshot.waypoints,
    localPlayerId,
    discoveredResourcesRef,
    getOrBuildTerrainTile,
    isWorldPointExplored,
    worldToScreen,
  ]);

  useEffect(() => {
    renderMap();
  }, [renderMap]);

  useEffect(() => {
    const onResize = () => renderMap();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [renderMap]);

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    const before = screenToWorld(sx, sy, rect.width, rect.height);
    const factor = e.deltaY < 0 ? 1.18 : 0.85;
    const nextZoom = Math.max(1.2, Math.min(12.0, viewRef.current.zoom * factor));
    viewRef.current.zoom = nextZoom;

    // Keep cursor anchored on the same world point
    viewRef.current.cx = before.x - (sx - rect.width / 2) / nextZoom;
    viewRef.current.cz = before.z - (sy - rect.height / 2) / nextZoom;
    setZoomReadout(Number(nextZoom.toFixed(1)));
    renderMap();
  };

  const tryPlaceOrDeleteWaypointAt = (clientX: number, clientY: number, isRightClick: boolean) => {
    const container = containerRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const { x, z } = screenToWorld(sx, sy, rect.width, rect.height);

    // Check if clicking near an existing waypoint -> remove it
    const hitWp = snapshot.waypoints.find((wp) => {
      const p = worldToScreen(wp.x, wp.z, rect.width, rect.height);
      return Math.hypot(p.sx - sx, p.sy - sy) <= 15;
    });
    if (hitWp) {
      onRemoveWaypoint(hitWp.id);
      return;
    }

    if (isRightClick || waypointMode) {
      onAddWaypoint(x, z, activeKind, customLabel);
    }
  };

  const adjustZoom = (factor: number) => {
    const nextZoom = Math.max(1.2, Math.min(12.0, viewRef.current.zoom * factor));
    viewRef.current.zoom = nextZoom;
    setZoomReadout(Number(nextZoom.toFixed(1)));
    renderMap();
  };

  const centerOn = (x: number, z: number) => {
    viewRef.current.cx = x;
    viewRef.current.cz = z;
    renderMap();
  };

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-[#0b0d0b] pointer-events-auto">
      {/* Top Map Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 bg-[#141614] border-b border-white/12">
        <div className="flex items-center gap-3">
          <span className="w-7 h-7 rounded-sm bg-[#cd412b] flex items-center justify-center text-white">
            <Compass className="w-4 h-4" />
          </span>
          <h2 className="font-display text-base font-bold tracking-wider uppercase text-slate-100">
            Мапа світу «ВАТРА»
          </h2>
          <span className="text-white/15" aria-hidden="true">|</span>
          <span className="text-xs font-mono-tabular text-slate-300">
            Координати: {Math.round(cursorWorld.x)} м, {Math.round(cursorWorld.z)} м
          </span>
          <span className="text-white/15 hidden md:inline" aria-hidden="true">|</span>
          <span className="text-xs text-slate-400 hidden md:inline">
            ЛКМ — перетягування · Колесо — масштаб · ПКМ — поставити або видалити мітку
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              if (!me) return;
              centerOn(me.x, me.z);
            }}
            className="px-3 py-1.5 rounded-sm bg-[#1b1e1a] hover:bg-[#232722] border border-white/12 text-xs font-medium text-slate-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <LocateFixed className="w-3.5 h-3.5 text-[#89c459]" />
            <span>До гравця</span>
          </button>
          <button
            type="button"
            onClick={() => centerOn(0, 0)}
            className="px-3 py-1.5 rounded-sm bg-[#1b1e1a] hover:bg-[#232722] border border-white/12 text-xs font-medium text-slate-200 flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Flame className="w-3.5 h-3.5 text-[#cd412b]" />
            <span>До Вогнища</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-sm bg-[#cd412b] hover:bg-[#dc4b34] text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <X className="w-3.5 h-3.5" />
            <span>Закрити (M)</span>
          </button>
        </div>
      </div>

      {/* Interactive Map Canvas Viewport */}
      <div ref={containerRef} className="relative flex-1 min-h-0 overflow-hidden select-none">
        <canvas
          ref={canvasRef}
          onWheel={handleWheel}
          onContextMenu={(e) => {
            e.preventDefault();
            tryPlaceOrDeleteWaypointAt(e.clientX, e.clientY, true);
          }}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            dragRef.current = {
              active: true,
              startX: e.clientX,
              startY: e.clientY,
              lastX: e.clientX,
              lastY: e.clientY,
              dist: 0,
            };
          }}
          onPointerMove={(e) => {
            const rect = containerRef.current?.getBoundingClientRect();
            if (rect) {
              const worldPos = screenToWorld(
                e.clientX - rect.left,
                e.clientY - rect.top,
                rect.width,
                rect.height
              );
              setCursorWorld(worldPos);
            }
            if (!dragRef.current.active) return;
            const dx = e.clientX - dragRef.current.lastX;
            const dy = e.clientY - dragRef.current.lastY;
            dragRef.current.lastX = e.clientX;
            dragRef.current.lastY = e.clientY;
            dragRef.current.dist += Math.hypot(dx, dy);

            viewRef.current.cx -= dx / viewRef.current.zoom;
            viewRef.current.cz -= dy / viewRef.current.zoom;
            renderMap();
          }}
          onPointerUp={(e) => {
            if (!dragRef.current.active) return;
            const wasClick = dragRef.current.dist < 5;
            dragRef.current.active = false;
            if (wasClick && e.button === 0) {
              tryPlaceOrDeleteWaypointAt(e.clientX, e.clientY, false);
            }
          }}
          onPointerLeave={() => {
            dragRef.current.active = false;
          }}
          className={`w-full h-full block ${
            waypointMode ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
          }`}
        />

        {/* Top-Left Waypoint Placement Toolbar */}
        <div className="absolute top-3 left-3 z-10 w-72 bg-[#141614]/94 border border-white/15 rounded-sm p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
              Мітки на мапі
            </span>
            <button
              type="button"
              onClick={() => setWaypointMode((p) => !p)}
              className={`px-2 py-1 rounded-xs text-[11px] font-semibold cursor-pointer transition-colors whitespace-nowrap border ${
                waypointMode
                  ? 'bg-[#cd412b] text-white border-[#e26d5a]'
                  : 'bg-[#1b1e1a] text-slate-300 hover:bg-[#232722] border-white/12'
              }`}
            >
              {waypointMode ? 'Режим мітки: УВІМК' : 'Поставити ЛКМ'}
            </button>
          </div>

          <div className="grid grid-cols-3 gap-1">
            {WAYPOINT_PRESETS.map((p) => (
              <button
                key={p.kind}
                type="button"
                onClick={() => {
                  setActiveKind(p.kind);
                  setWaypointMode(true);
                }}
                className={`px-1 py-1.5 rounded-xs text-[11px] font-medium flex flex-col items-center gap-1 border cursor-pointer transition-colors ${
                  activeKind === p.kind
                    ? 'bg-[#2d628c] border-[#5ba3d9] text-white'
                    : 'bg-[#1b1e1a] border-white/10 text-slate-400 hover:text-slate-200'
                }`}
              >
                {p.kind === 'pin' && <MapPin className="w-3.5 h-3.5 text-amber-400" />}
                {p.kind === 'resource' && <Mountain className="w-3.5 h-3.5 text-[#89c459]" />}
                {p.kind === 'danger' && <ShieldAlert className="w-3.5 h-3.5 text-[#e26d5a]" />}
                <span className="truncate w-full text-center">{p.label}</span>
              </button>
            ))}
          </div>

          <input
            type="text"
            value={customLabel}
            onChange={(e) => setCustomLabel(e.target.value)}
            maxLength={20}
            placeholder="Підпис мітки (необов’язково)..."
            className="w-full px-2.5 py-1.5 text-xs bg-[#1b1e1a] border border-white/15 rounded-xs text-slate-100 focus:outline-none focus:border-[#cd412b]"
          />

          {snapshot.waypoints.length > 0 && (
            <div className="space-y-1 max-h-36 overflow-y-auto pt-1.5 border-t border-white/10">
              {snapshot.waypoints.map((wp) => {
                const dist = me ? Math.round(Math.hypot(wp.x - me.x, wp.z - me.z)) : 0;
                const preset = WAYPOINT_PRESETS.find((p) => p.kind === wp.kind) ?? WAYPOINT_PRESETS[0];
                return (
                  <div
                    key={wp.id}
                    className="flex items-center justify-between gap-2 text-xs px-2 py-1 rounded-xs bg-[#1b1e1a] hover:bg-[#232722]"
                  >
                    <button
                      type="button"
                      onClick={() => centerOn(wp.x, wp.z)}
                      className="flex items-center gap-2 min-w-0 text-left cursor-pointer flex-1"
                    >
                      <span
                        className="w-2 h-2 rounded-xs shrink-0"
                        style={{ backgroundColor: preset.color }}
                      />
                      <span className="text-slate-100 truncate">{wp.label}</span>
                      <span className="ml-auto font-mono-tabular text-[11px] text-slate-400">
                        {dist} м
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveWaypoint(wp.id)}
                      className="text-slate-400 hover:text-[#e26d5a] cursor-pointer p-0.5"
                      title="Видалити мітку"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Bottom-Left Compact Legend */}
        <div className="absolute bottom-3 left-3 z-10 px-3.5 py-2 bg-[#141614]/94 border border-white/15 rounded-sm flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-300">
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#ff8a2b] inline-block" />
            Вогнище
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#f59e0b] inline-block" />
            Вежа
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#34d399] inline-block" />
            Намет
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#2c5439] inline-block" />
            Ліс / Скелі
          </span>
          <span className="flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-xs bg-[#38a3be] inline-block" />
            Водойма
          </span>
        </div>

        {/* Bottom-Right Zoom Controls */}
        <div className="absolute bottom-3 right-3 z-10 flex items-center gap-1 bg-[#141614]/94 border border-white/15 rounded-sm p-1">
          <button
            type="button"
            onClick={() => adjustZoom(0.8)}
            className="p-1.5 rounded-xs bg-[#1b1e1a] hover:bg-[#232722] text-slate-200 cursor-pointer"
            title="Віддалити"
          >
            <Minus className="w-4 h-4" />
          </button>
          <span className="px-2 text-xs font-mono-tabular text-slate-200 min-w-[44px] text-center">
            {zoomReadout}x
          </span>
          <button
            type="button"
            onClick={() => adjustZoom(1.25)}
            className="p-1.5 rounded-xs bg-[#1b1e1a] hover:bg-[#232722] text-slate-200 cursor-pointer"
            title="Наблизити"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
