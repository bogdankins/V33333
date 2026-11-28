import React, { useEffect, useState } from 'react';
import { Flame, RefreshCw, Users, ArrowRight, Check, Sparkles } from 'lucide-react';
import {
  ANIME_VRM_SKINS,
  PLAYER_SKINS,
  type PlayerSkinDefinition,
  type PlayerSkinId,
  type RoomSummary,
} from '../shared/gameTypes';

interface LobbyModalProps {
  initialRoomCode: string;
  selectedSkin: PlayerSkinId;
  connecting: boolean;
  error: string | null;
  onSelectSkin: (skinId: PlayerSkinId) => void;
  onJoinRoom: (roomId: string, playerName: string, skinId: PlayerSkinId) => void;
}

const AnimePortraitBadge: React.FC<{ skin: PlayerSkinDefinition; isSelected: boolean }> = ({
  skin,
  isSelected,
}) => {
  const hair = skin.hairColor ?? '#e8c28c';
  return (
    <div
      className={`relative w-12 h-12 rounded-lg overflow-hidden border shrink-0 transition-transform duration-150 ${
        isSelected
          ? 'border-amber-300/90 scale-[1.03] shadow-[0_0_16px_rgba(251,191,36,0.28)]'
          : 'border-white/15 group-hover:border-white/30'
      }`}
      style={{
        background: `radial-gradient(circle at 50% 24%, ${skin.accent}44 0%, ${skin.jacket}aa 58%, #0b1017 100%)`,
      }}
    >
      <svg viewBox="0 0 48 48" className="w-full h-full" aria-hidden="true">
        {/* Back hair silhouette */}
        <path
          d={
            skin.hairStyle === 'braid'
              ? 'M12 20 C11 10 37 10 36 20 L38 42 L31 38 L24 44 L17 38 L10 42 Z'
              : 'M11 22 C11 9 37 9 37 22 L40 36 C36 33 34 30 33 27 L15 27 C14 30 12 33 8 36 Z'
          }
          fill={hair}
          opacity="0.92"
        />
        {/* Winter coat shoulders */}
        <path d="M9 48 C10 36 16 33 24 33 C32 33 38 36 39 48 Z" fill={skin.jacket} />
        {/* Scarf collar */}
        <path d="M16 33 Q24 38 32 33 L30 38 Q24 41 18 38 Z" fill={skin.scarf} />
        {/* Face */}
        <ellipse cx="24" cy="22.5" rx="7.6" ry="8.4" fill="#f7decb" />
        {/* Stylized anime eyes */}
        <ellipse cx="21" cy="23.2" rx="1.45" ry="1.85" fill="#1b2233" />
        <ellipse cx="27" cy="23.2" rx="1.45" ry="1.85" fill="#1b2233" />
        <circle cx="21.45" cy="22.55" r="0.55" fill={skin.accent} />
        <circle cx="27.45" cy="22.55" r="0.55" fill={skin.accent} />
        <circle cx="20.55" cy="22.3" r="0.45" fill="#ffffff" />
        <circle cx="26.55" cy="22.3" r="0.45" fill="#ffffff" />
        {/* Soft blush */}
        <ellipse cx="18.7" cy="25.2" rx="1.2" ry="0.6" fill="#f472b6" opacity="0.35" />
        <ellipse cx="29.3" cy="25.2" rx="1.2" ry="0.6" fill="#f472b6" opacity="0.35" />
        {/* Front anime bangs */}
        <path
          d="M15.2 20.5 C16 12.5 32 12.5 32.8 20.5 C30.5 17.5 28.5 19.5 26.8 17.2 C25.2 20 22.8 20 21.2 17.2 C19.5 19.5 17.5 17.5 15.2 20.5 Z"
          fill={hair}
        />
        {/* Ribbon / hair clip accent */}
        <circle cx="30.5" cy="16.4" r="2.1" fill={skin.accent} />
      </svg>
      {isSelected && (
        <span className="absolute right-1 bottom-1 w-4 h-4 rounded-full bg-amber-400 text-slate-950 flex items-center justify-center shadow">
          <Check className="w-2.5 h-2.5 stroke-[3]" />
        </span>
      )}
    </div>
  );
};

export const LobbyModal: React.FC<LobbyModalProps> = ({
  initialRoomCode,
  selectedSkin,
  connecting,
  error,
  onSelectSkin,
  onJoinRoom,
}) => {
  const [playerName, setPlayerName] = useState('Мандрівник');
  const [roomCode, setRoomCode] = useState(initialRoomCode);
  const [rooms, setRooms] = useState<RoomSummary[]>([]);
  const [loadingRooms, setLoadingRooms] = useState(false);

  const isClassicSkin = !ANIME_VRM_SKINS.some((s) => s.id === selectedSkin);
  const [showClassicSkins, setShowClassicSkins] = useState(isClassicSkin);

  const fetchRooms = async () => {
    setLoadingRooms(true);
    try {
      const res = await fetch('/api/rooms');
      if (res.ok) {
        const data = await res.json();
        setRooms(Array.isArray(data.rooms) ? data.rooms : []);
      }
    } catch {
      // Ignore network error during refresh
    } finally {
      setLoadingRooms(false);
    }
  };

  useEffect(() => {
    fetchRooms();
  }, []);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onJoinRoom(roomCode.trim().toUpperCase(), playerName.trim() || 'Мандрівник', selectedSkin);
  };

  const activeSkinDef = PLAYER_SKINS.find((s) => s.id === selectedSkin) ?? ANIME_VRM_SKINS[0];
  const classicSkins = PLAYER_SKINS.filter((s) => !s.vrmUrl);

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/90 p-4 sm:p-6 overflow-y-auto">
      <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 gap-7 bg-[#0b1017]/95 border border-white/12 rounded-xl shadow-[0_24px_60px_rgba(0,0,0,0.65)] p-6 sm:p-8">
        {/* Left column: Identity, Anime VRM Character Picker & Join / Create form */}
        <div className="lg:col-span-7 flex flex-col justify-between gap-5">
          <div>
            <div className="flex items-center gap-2.5 mb-2.5">
              <span className="w-6 h-6 rounded-md bg-gradient-to-br from-amber-500 to-orange-600 flex items-center justify-center text-white shadow-sm">
                <Flame className="w-3.5 h-3.5" />
              </span>
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Кооперативне 3D-виживання · До 4 гравців
              </span>
            </div>
            <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-wider uppercase text-slate-50 mb-2">
              ВАТРА
            </h1>
            <p className="text-sm leading-relaxed text-slate-300/90 max-w-md">
              Збирайте деревину, кремінь і вугілля в засніжених Карпатах, підтримуйте вогнище, ставте мисливські пастки, ховайтеся від заметілі та відбивайте нічні хвилі хижаків.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="player-name" className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                Ваше ім’я
              </label>
              <input
                id="player-name"
                type="text"
                maxLength={16}
                value={playerName}
                onChange={(e) => setPlayerName(e.target.value)}
                placeholder="Мандрівник"
                className="w-full px-3.5 py-2.5 text-sm bg-slate-900/90 border border-white/12 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-400/70 transition-colors"
              />
            </div>

            {/* 4 Anime VRM Characters Picker */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                  <span>Аніме-персонажі (VRM)</span>
                </span>
                <div className="flex items-center gap-2.5">
                  <span className="text-[11px] font-medium text-amber-300/90">
                    {activeSkinDef.name} · {activeSkinDef.subtitle}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowClassicSkins((v) => !v)}
                    className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 hover:text-slate-200 underline underline-offset-2 cursor-pointer"
                  >
                    {showClassicSkins ? 'Сховати класичні' : 'Класичні'}
                  </button>
                </div>
              </div>

              <div
                className="grid grid-cols-2 sm:grid-cols-4 gap-2"
                role="group"
                aria-label="Вибір аніме-персонажа VRM"
              >
                {ANIME_VRM_SKINS.map((skin) => {
                  const isSelected = skin.id === selectedSkin;
                  const fileLabel = skin.vrmUrl.split('/').pop() ?? skin.id;
                  return (
                    <button
                      key={skin.id}
                      type="button"
                      onClick={() => onSelectSkin(skin.id)}
                      aria-pressed={isSelected}
                      data-vrm-path={skin.vrmUrl}
                      title={`${skin.name} — ${skin.subtitle} (${skin.vrmUrl})`}
                      className={`group relative flex flex-col items-center gap-1.5 px-2.5 py-2.5 rounded-lg border text-center transition-all cursor-pointer ${
                        isSelected
                          ? 'bg-amber-500/14 border-amber-400/85 shadow-[0_0_0_1px_rgba(251,191,36,0.3)]'
                          : 'bg-slate-900/80 border-white/10 hover:border-white/25 hover:bg-slate-900'
                      }`}
                    >
                      <AnimePortraitBadge skin={skin} isSelected={isSelected} />
                      <div className="w-full min-w-0">
                        <div
                          className={`text-xs font-bold leading-tight truncate ${
                            isSelected ? 'text-amber-200' : 'text-slate-100 group-hover:text-white'
                          }`}
                        >
                          {skin.name}
                        </div>
                        <div className="text-[10px] text-slate-400 leading-tight truncate mt-0.5">
                          {skin.subtitle}
                        </div>
                        <div className="text-[9px] font-mono-tabular text-slate-500 truncate mt-0.5">
                          {fileLabel}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Optional Classic Low-Poly Skins drawer */}
              {showClassicSkins && (
                <div
                  className="pt-2 border-t border-white/8 grid grid-cols-3 sm:grid-cols-5 gap-1.5"
                  role="group"
                  aria-label="Класичні скіни персонажа"
                >
                  {classicSkins.map((skin) => {
                    const isSelected = skin.id === selectedSkin;
                    return (
                      <button
                        key={skin.id}
                        type="button"
                        onClick={() => onSelectSkin(skin.id)}
                        aria-pressed={isSelected}
                        title={`${skin.name} (${skin.subtitle})`}
                        className={`group relative flex items-center gap-1.5 px-2 py-1.5 rounded-md border transition-all cursor-pointer ${
                          isSelected
                            ? 'bg-amber-500/14 border-amber-400/80'
                            : 'bg-slate-900/70 border-white/10 hover:border-white/25'
                        }`}
                      >
                        <span
                          className="w-3.5 h-3.5 rounded-sm border border-white/20 shrink-0"
                          style={{ backgroundColor: skin.jacket }}
                        />
                        <span
                          className={`text-[10px] font-semibold truncate ${
                            isSelected ? 'text-amber-200' : 'text-slate-300'
                          }`}
                        >
                          {skin.name}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div>
              <label htmlFor="room-code" className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                Код кімнати (залиште порожнім, щоб створити нову)
              </label>
              <div className="flex gap-2.5">
                <input
                  id="room-code"
                  type="text"
                  maxLength={8}
                  value={roomCode}
                  onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
                  placeholder="Напр. V7K2"
                  className="flex-1 px-3.5 py-2.5 text-sm font-mono-tabular uppercase bg-slate-900/90 border border-white/12 rounded-lg text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-amber-400/70 transition-colors"
                />
                <button
                  type="submit"
                  disabled={connecting}
                  className="px-5 py-2.5 text-sm font-semibold bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-500 hover:to-orange-500 disabled:opacity-50 text-white rounded-lg shadow-sm transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <span>{roomCode.trim() ? 'Приєднатися' : 'Створити гру'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            {error && (
              <p className="text-xs text-rose-400 font-medium">{error}</p>
            )}
          </form>

          <div className="pt-3.5 border-t border-white/10 text-xs text-slate-400 flex flex-wrap gap-x-3.5 gap-y-1.5">
            <span>WASD — рух</span>
            <span aria-hidden="true">·</span>
            <span>Миша — огляд</span>
            <span aria-hidden="true">·</span>
            <span>Shift — біг</span>
            <span aria-hidden="true">·</span>
            <span>1–0 / колесо — слоти</span>
            <span aria-hidden="true">·</span>
            <span>I — інвентар</span>
            <span aria-hidden="true">·</span>
            <span>M — мапа</span>
            <span aria-hidden="true">·</span>
            <span>V — камера</span>
          </div>
        </div>

        {/* Right column: Active Co-op Rooms */}
        <div className="lg:col-span-5 flex flex-col justify-between border-t lg:border-t-0 lg:border-l border-white/10 pt-6 lg:pt-0 lg:pl-7">
          <div>
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-200 flex items-center gap-2">
                <Users className="w-4 h-4 text-amber-400" />
                <span>Відкриті кімнати</span>
              </h2>
              <button
                type="button"
                onClick={fetchRooms}
                className="p-1.5 text-slate-400 hover:text-slate-100 transition-colors cursor-pointer rounded-md hover:bg-white/5"
                title="Оновити список"
              >
                <RefreshCw className={`w-4 h-4 ${loadingRooms ? 'animate-spin' : ''}`} />
              </button>
            </div>

            {rooms.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-400 border border-dashed border-white/12 rounded-lg px-4 bg-slate-900/50">
                Зараз немає активних кімнат. Створіть нову та надішліть код або посилання друзям.
              </div>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {rooms.map((r) => (
                  <button
                    key={r.roomId}
                    type="button"
                    disabled={connecting}
                    onClick={() => onJoinRoom(r.roomId, playerName.trim() || 'Мандрівник', selectedSkin)}
                    className="w-full flex items-center justify-between px-3.5 py-2.5 bg-slate-900/80 hover:bg-slate-800/90 border border-white/10 hover:border-amber-400/40 rounded-lg text-left transition-colors cursor-pointer"
                  >
                    <div>
                      <div className="text-sm font-mono-tabular font-bold text-slate-100">
                        {r.roomId}
                      </div>
                      <div className="text-xs text-slate-400">
                        День {r.dayCount} · {r.phase === 'night' ? 'Ніч' : 'День'}
                      </div>
                    </div>
                    <div className="text-xs font-mono-tabular text-emerald-400 font-semibold">
                      {r.playerCount}/{r.maxPlayers}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="mt-6 pt-4 border-t border-white/10 text-xs text-slate-400 leading-relaxed">
            Порада: щоб грати удвох на одному пристрої, відкрийте це посилання у сусідній вкладці та введіть код кімнати.
          </div>
        </div>
      </div>
    </div>
  );
};
