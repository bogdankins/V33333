import React, { useMemo, useState } from 'react';
import { Hammer, Package, X } from 'lucide-react';
import {
  CRAFT_RECIPES,
  HOTBAR_SIZE,
  ITEMS,
  countItemInInventory,
  getHotbarKeyLabel,
  type CraftCategory,
  type CraftRecipe,
  type InventorySlot,
  type PlayerState,
} from '../shared/gameTypes';
import { ItemIcon } from './ItemIcon';

interface InventoryModalProps {
  player: PlayerState;
  onClose: () => void;
  onMoveItem: (fromSlot: number, toSlot: number) => void;
  onSelectHotbar: (slot: number) => void;
  onCraft: (recipeId: string) => void;
  onUseItem: (slot: number) => void;
}

const CRAFT_TABS: { id: CraftCategory; label: string }[] = [
  { id: 'all', label: 'Усе' },
  { id: 'tools', label: 'Інструменти' },
  { id: 'weapons', label: 'Зброя' },
  { id: 'structures', label: 'Споруди' },
  { id: 'consumables', label: 'Зілля та їжа' },
];

export const InventoryModal: React.FC<InventoryModalProps> = ({
  player,
  onClose,
  onMoveItem,
  onSelectHotbar,
  onCraft,
  onUseItem,
}) => {
  const [selectedSlot, setSelectedSlot] = useState<number | null>(null);
  const [dragFromSlot, setDragFromSlot] = useState<number | null>(null);
  const [dragOverSlot, setDragOverSlot] = useState<number | null>(null);
  const [hoveredSlot, setHoveredSlot] = useState<number | null>(null);
  const [craftTab, setCraftTab] = useState<CraftCategory>('all');

  const inventory = player.inventory;

  const filteredRecipes = useMemo(() => {
    if (craftTab === 'all') return CRAFT_RECIPES;
    return CRAFT_RECIPES.filter((r) => r.category === craftTab);
  }, [craftTab]);

  const inspectSlotIndex = hoveredSlot ?? selectedSlot;
  const inspectedItem = useMemo(() => {
    if (inspectSlotIndex === null) return null;
    const s = inventory[inspectSlotIndex];
    return s ? { slot: s, def: ITEMS[s.itemId], slotIndex: inspectSlotIndex } : null;
  }, [inspectSlotIndex, inventory]);

  const handleSlotClick = (idx: number) => {
    if (selectedSlot === null) {
      if (inventory[idx]) {
        setSelectedSlot(idx);
      } else if (idx < HOTBAR_SIZE) {
        onSelectHotbar(idx);
      }
      return;
    }

    if (selectedSlot === idx) {
      setSelectedSlot(null);
      if (idx < HOTBAR_SIZE) {
        onSelectHotbar(idx);
      }
      return;
    }

    onMoveItem(selectedSlot, idx);
    setSelectedSlot(null);
  };

  const handleSlotRightClick = (e: React.MouseEvent, idx: number) => {
    e.preventDefault();
    const s = inventory[idx];
    if (!s) return;
    const def = ITEMS[s.itemId];
    if (def.category === 'consumable') {
      onUseItem(idx);
    } else if (idx >= HOTBAR_SIZE) {
      const emptyHotbar = inventory.slice(0, HOTBAR_SIZE).findIndex((x) => !x);
      const targetSlot = emptyHotbar >= 0 ? emptyHotbar : player.activeSlot;
      onMoveItem(idx, targetSlot);
      onSelectHotbar(targetSlot);
    } else {
      onSelectHotbar(idx);
    }
    setSelectedSlot(null);
  };

  const renderSlot = (idx: number, isHotbar: boolean) => {
    const slotData: InventorySlot | null = inventory[idx] ?? null;
    const def = slotData ? ITEMS[slotData.itemId] : null;
    const isSelected = selectedSlot === idx;
    const isEquipped = isHotbar && player.activeSlot === idx;
    const isDragTarget = dragOverSlot === idx;
    const keyLabel = isHotbar ? getHotbarKeyLabel(idx) : null;

    return (
      <button
        key={idx}
        type="button"
        draggable={Boolean(slotData)}
        onDragStart={(e) => {
          setDragFromSlot(idx);
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', String(idx));
        }}
        onDragOver={(e) => {
          e.preventDefault();
          if (dragOverSlot !== idx) setDragOverSlot(idx);
        }}
        onDragLeave={() => {
          if (dragOverSlot === idx) setDragOverSlot(null);
        }}
        onDrop={(e) => {
          e.preventDefault();
          const raw = e.dataTransfer.getData('text/plain');
          const fromIdx = dragFromSlot !== null ? dragFromSlot : Number(raw);
          setDragFromSlot(null);
          setDragOverSlot(null);
          if (Number.isInteger(fromIdx) && fromIdx !== idx) {
            onMoveItem(fromIdx, idx);
            setSelectedSlot(null);
          }
        }}
        onDragEnd={() => {
          setDragFromSlot(null);
          setDragOverSlot(null);
        }}
        onClick={() => handleSlotClick(idx)}
        onDoubleClick={() => {
          if (!slotData) return;
          if (ITEMS[slotData.itemId].category === 'consumable') {
            onUseItem(idx);
          } else if (isHotbar) {
            onSelectHotbar(idx);
          }
        }}
        onContextMenu={(e) => handleSlotRightClick(e, idx)}
        onMouseEnter={() => setHoveredSlot(idx)}
        onMouseLeave={() => {
          if (hoveredSlot === idx) setHoveredSlot(null);
        }}
        className={`relative h-[52px] w-[52px] rounded-[2px] border flex flex-col items-center justify-center transition-colors select-none cursor-pointer ${
          isDragTarget
            ? 'bg-[#232b32] border-[#d48234]'
            : isSelected
              ? 'bg-[#2c1c13] border-[#d98438] shadow-[inset_0_0_8px_rgba(217,132,56,0.22)]'
              : isEquipped
                ? 'bg-[#221810] border-[#c87d34] shadow-[0_0_10px_rgba(200,125,52,0.24)]'
                : 'bg-[#14181c] border-[#39424b]/80 hover:border-[#5d6975] hover:bg-[#1a2026]'
        }`}
      >
        {keyLabel && (
          <span
            className={`absolute top-1 left-1.5 text-[10px] font-mono-tabular leading-none ${
              isEquipped ? 'text-[#e8ad6a] font-bold' : 'text-[#7e8892]'
            }`}
          >
            {keyLabel}
          </span>
        )}
        {slotData && def && (
          <>
            <ItemIcon itemId={slotData.itemId} className="w-6 h-6" />
            {slotData.count > 1 && (
              <span className="absolute bottom-1 right-1.5 text-[10px] font-bold font-mono-tabular text-[#ece4d8] leading-none">
                {slotData.count}
              </span>
            )}
          </>
        )}
      </button>
    );
  };

  const canCraftRecipe = (recipe: CraftRecipe) =>
    recipe.ingredients.every((ing) => countItemInInventory(inventory, ing.itemId) >= ing.count);

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-[#080a0c]/82 p-4 pointer-events-auto"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        data-testid="inventory-modal"
        className="w-full max-w-4xl bg-[#0f1215] border border-[#47525e]/75 rounded-[3px] shadow-[0_18px_48px_rgba(2,5,8,0.75)] overflow-hidden flex flex-col max-h-[90vh]"
      >
        {/* Dark Carpathians Forged-Iron Header */}
        <div className="flex items-center justify-between px-5 py-3 border-b border-[#38414a]/75 bg-[#15191d]">
          <div className="flex items-center gap-3">
            <span className="w-7 h-7 rounded-[2px] bg-[#261a11] border border-[#c87d34]/60 flex items-center justify-center text-[#de974e]">
              <Package className="w-4 h-4" />
            </span>
            <div>
              <h2 className="font-display text-base font-bold tracking-wider uppercase text-[#ebe3d7] leading-tight">
                Інвентар та Ремесло
              </h2>
              <p className="text-[11px] text-[#8d97a1] hidden sm:block">
                Перетягування або клік — перемістити · ПКМ — використати / взяти в руку
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-[#1a2026] hover:bg-[#5e2723] border border-[#434d58]/70 hover:border-[#9e4740] text-[#dcd5ca] hover:text-[#f5ede3] rounded-[2px] text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap"
          >
            <X className="w-3.5 h-3.5" />
            <span>Закрити (I)</span>
          </button>
        </div>

        {/* Main Workspace */}
        <div className="grid grid-cols-1 lg:grid-cols-[auto_1fr] gap-5 p-5 overflow-y-auto">
          {/* Left Column: Backpack (18) + Quickbar (10) + Inspector */}
          <div className="space-y-4">
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#8e98a2]">
                  Наплічник (18)
                </span>
                {selectedSlot !== null && (
                  <span className="text-[11px] text-[#df9a52]">Оберіть цільову комірку...</span>
                )}
              </div>
              <div className="grid grid-cols-6 gap-1.5">
                {Array.from({ length: 18 }, (_, i) => renderSlot(HOTBAR_SIZE + i, false))}
              </div>
            </div>

            <div className="pt-3 border-t border-[#363f48]/65">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#8e98a2]">
                  Швидкий доступ (1–9, 0)
                </span>
                <span className="text-[11px] text-[#8e98a2]">
                  У руці:{' '}
                  <strong className="text-[#ebe3d7]">
                    {player.equippedItem ? ITEMS[player.equippedItem].name : 'Порожня рука'}
                  </strong>
                </span>
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {Array.from({ length: HOTBAR_SIZE }, (_, i) => renderSlot(i, true))}
              </div>
            </div>

            {/* Stationary Item Inspector */}
            <div className="min-h-[118px] rounded-[2px] bg-[#14181c] border border-[#39424b]/75 p-3.5">
              {inspectedItem ? (
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <div className="w-9 h-9 rounded-[2px] bg-[#0f1215] border border-[#3d4650]/75 flex items-center justify-center shrink-0">
                        <ItemIcon itemId={inspectedItem.slot.itemId} className="w-5 h-5" />
                      </div>
                      <div>
                        <div className="text-sm font-bold text-[#ebe3d7] leading-tight">
                          {inspectedItem.def.name}
                        </div>
                        <div className="text-[11px] text-[#8d97a1]">
                          {inspectedItem.def.categoryLabel} · У стосі:{' '}
                          <span className="font-mono-tabular text-[#d8d0c4]">
                            {inspectedItem.slot.count}/{inspectedItem.def.maxStack}
                          </span>
                        </div>
                      </div>
                    </div>

                    {inspectedItem.def.category === 'consumable' && (
                      <button
                        type="button"
                        onClick={() => onUseItem(inspectedItem.slotIndex)}
                        className="px-2.5 py-1 bg-[#486646] hover:bg-[#577a54] border border-[#6f946c]/60 text-[#eef2ec] text-[11px] font-semibold rounded-[2px] cursor-pointer shrink-0"
                      >
                        Використати
                      </button>
                    )}
                  </div>
                  <p className="text-xs text-[#b8c0c7] leading-relaxed">
                    {inspectedItem.def.desc}
                  </p>
                  <div className="flex flex-wrap gap-x-3 gap-y-1 pt-1.5 border-t border-[#363f48]/60 text-[11px] text-[#d69752]">
                    {inspectedItem.def.stats.map((st, idx) => (
                      <span key={idx} className="whitespace-nowrap">
                        · {st}
                      </span>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="h-full flex items-center justify-center text-xs text-[#6f7984] py-6 text-center">
                  Наведіть або клікніть предмет, щоб переглянути його характеристики.
                </div>
              )}
            </div>
          </div>

          {/* Right Column: Crafting Panel */}
          <div className="flex flex-col min-h-0 border-t lg:border-t-0 lg:border-l border-[#363f48]/65 pt-4 lg:pt-0 lg:pl-5">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <Hammer className="w-4 h-4 text-[#d48234]" />
                <h3 className="text-xs font-bold text-[#dcd5ca] uppercase tracking-wider">
                  Швидке ремесло
                </h3>
              </div>
            </div>

            {/* Category Tabs */}
            <div className="flex flex-wrap gap-1 mb-3">
              {CRAFT_TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCraftTab(tab.id)}
                  className={`px-2.5 py-1 rounded-[2px] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap border ${
                    craftTab === tab.id
                      ? 'bg-[#2a1c12] text-[#ebc18d] border-[#c87d34]/75'
                      : 'bg-[#14181c] text-[#a7b0b9] border-[#38414a]/70 hover:bg-[#1b2127] hover:text-[#e6dfd4]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Recipes List */}
            <div className="space-y-1.5 overflow-y-auto max-h-[410px] pr-1">
              {filteredRecipes.map((recipe) => {
                const outDef = ITEMS[recipe.outputItemId];
                const craftable = canCraftRecipe(recipe);

                return (
                  <div
                    key={recipe.id}
                    className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 p-2.5 rounded-[2px] bg-[#14181c] border border-[#38414a]/70"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-[2px] bg-[#0f1215] border border-[#3d4650]/75 flex items-center justify-center shrink-0">
                        <ItemIcon itemId={recipe.outputItemId} className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-[#ebe3d7] truncate">
                            {outDef.name}
                          </span>
                          {recipe.outputCount > 1 && (
                            <span className="text-xs font-mono-tabular font-bold text-[#d99852]">
                              ×{recipe.outputCount}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#8d97a1] line-clamp-1 mb-1">
                          {outDef.stats[0] || outDef.desc}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono-tabular">
                          {recipe.ingredients.map((ing) => {
                            const have = countItemInInventory(inventory, ing.itemId);
                            const ok = have >= ing.count;
                            return (
                              <span
                                key={ing.itemId}
                                className={`flex items-center gap-1 whitespace-nowrap ${
                                  ok ? 'text-[#89ad84]' : 'text-[#c26b62]'
                                }`}
                              >
                                <ItemIcon itemId={ing.itemId} className="w-3.5 h-3.5" />
                                <span>
                                  {ITEMS[ing.itemId].shortName}: {have}/{ing.count}
                                </span>
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={!craftable}
                      onClick={() => onCraft(recipe.id)}
                      className="px-3 py-1.5 rounded-[2px] text-xs font-semibold bg-[#476445] hover:bg-[#577a54] border border-[#6e926b]/55 disabled:bg-[#191e23] disabled:border-[#343c44]/60 disabled:text-[#66707a] text-[#eef2ec] transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap shrink-0"
                    >
                      Змайструвати
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
