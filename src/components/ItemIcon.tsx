import React from 'react';
import type { ItemId } from '../shared/gameTypes';

interface ItemIconProps {
  itemId: ItemId;
  className?: string;
}

/**
 * Custom restrained engraved SVG icons in a unified "Dark Carpathians" survival palette:
 * - Warm bone/parchment (#dfd5c3)
 * - Forged dark steel (#9ca8b4)
 * - Oiled timber (#a4805c)
 * - Smoldering coal amber (#d48234)
 * - Muted dried berry crimson (#a84b44) & alpine herb sage (#789675)
 */
export const ItemIcon: React.FC<ItemIconProps> = ({ itemId, className = 'w-5 h-5' }) => {
  const common = {
    viewBox: '0 0 24 24',
    fill: 'none',
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    className,
    'aria-hidden': true,
  };

  switch (itemId) {
    case 'stone_axe':
      return (
        <svg {...common}>
          {/* Curved ash haft */}
          <path d="M5.5 19.5C8.5 16.5 12 13 15.5 8.5" stroke="#a4805c" strokeWidth="2.1" />
          {/* Leather grip wrap */}
          <path d="M6.8 18.2L9.4 15.6" stroke="#6d523a" strokeWidth="2.8" />
          {/* Forged bearded blade + honed cutting edge */}
          <path
            d="M14.2 6.4L18.2 4.6C19.6 6.8 19.5 10.6 17.5 13.6C15.9 13.1 14.9 11.9 14.5 10.2L12.7 8.4Z"
            fill="#2b333b"
            stroke="#b6c2cd"
            strokeWidth="1.45"
          />
          <path d="M18.2 4.9C19.4 7.1 19.3 10.5 17.6 13.3" stroke="#e4ddd2" strokeWidth="1.2" />
        </svg>
      );

    case 'improved_axe':
      return (
        <svg {...common}>
          <path d="M5.5 19.5C8.5 16.5 12 13 15.5 8.5" stroke="#a4805c" strokeWidth="2.1" />
          <path
            d="M14.2 6.4L18.2 4.6C19.6 6.8 19.5 10.6 17.5 13.6C15.9 13.1 14.9 11.9 14.5 10.2L12.7 8.4Z"
            fill="#293942"
            stroke="#bce0ed"
            strokeWidth="1.5"
          />
          <path d="M18.2 4.9C19.4 7.1 19.3 10.5 17.6 13.3" stroke="#f1f8fb" strokeWidth="1.2" />
        </svg>
      );

    case 'runic_axe':
      return (
        <svg {...common}>
          <path d="M5 19.5C8.2 16.4 11.8 12.6 15.6 8" stroke="#8f7254" strokeWidth="2.1" />
          <path
            d="M13.8 5.8L18.8 3.8C20.4 6.6 20.1 11.2 17.6 14.5C15.8 13.8 14.7 12.2 14.2 10.2L12.3 8.1Z"
            fill="#24323c"
            stroke="#94b5ca"
            strokeWidth="1.5"
          />
          <path d="M15.8 7.6L16.9 9.2L15.6 10.8" stroke="#c7dfee" strokeWidth="1.15" />
          <path d="M18.7 4.2C20.1 6.9 19.8 11 17.6 14.1" stroke="#e6eef4" strokeWidth="1.2" />
        </svg>
      );

    case 'hunting_bow':
      return (
        <svg {...common}>
          {/* Bowstring */}
          <path d="M7 4.5L19.5 17" stroke="#9aa5b0" strokeWidth="1.15" strokeDasharray="2 1.5" />
          {/* Recurved timber limbs */}
          <path
            d="M7 4.5C5.2 9.4 7.5 15.8 19.5 17"
            stroke="#b08960"
            strokeWidth="2.1"
          />
          {/* Nocked arrow */}
          <path d="M7.5 16.5L17.8 6.2" stroke="#dfd5c3" strokeWidth="1.5" />
          <path d="M15.3 6.2H17.8V8.7" stroke="#dfd5c3" strokeWidth="1.4" />
        </svg>
      );

    case 'torch':
      return (
        <svg {...common}>
          {/* Charred wooden handle */}
          <path d="M7.5 20L12.6 12.2" stroke="#9b7856" strokeWidth="2.4" />
          <path d="M11.1 13.6L14.2 11.4" stroke="#5d4635" strokeWidth="2.2" />
          {/* Smoldering outer flame + warm core */}
          <path
            d="M14.2 11.2C16.8 9.8 17.6 6.8 15.4 4C15.2 5.9 13.7 6.8 12.8 5.4C11.1 7.2 11.1 10.2 14.2 11.2Z"
            fill="#9b4319"
            stroke="#e09446"
            strokeWidth="1.35"
          />
          <path d="M14.3 9.7C15.2 8.9 15.3 7.6 14.6 6.6C13.7 7.6 13.6 8.9 14.3 9.7Z" fill="#f0c784" />
        </svg>
      );

    case 'ember_heart':
      return (
        <svg {...common}>
          <path
            d="M12 3.5L18.5 9.2L16.2 18.2L12 20.5L7.8 18.2L5.5 9.2Z"
            fill="#341911"
            stroke="#d48234"
            strokeWidth="1.5"
          />
          <path d="M12 6.5L15.4 10.8L12 17.2L8.6 10.8Z" fill="#b3491c" stroke="#f0be7a" strokeWidth="1.15" />
        </svg>
      );

    case 'flint':
      return (
        <svg {...common}>
          <path
            d="M5.5 16.5L8.8 7.4L15.2 5L18.8 11.4L14.2 18.6L8.2 18.2Z"
            fill="#242930"
            stroke="#c9d4de"
            strokeWidth="1.5"
          />
          <path d="M8.8 7.4L13.5 11.6L18.8 11.4M13.5 11.6L14.2 18.6" stroke="#7d8a96" strokeWidth="1.2" />
          <path d="M16.2 6.4L18.5 5.2" stroke="#f0b76a" strokeWidth="1.25" />
        </svg>
      );

    case 'meat':
      return (
        <svg {...common}>
          <path
            d="M5.5 15.2C4.6 11.5 7.4 6.8 12.2 5.8C16.2 5 19.2 7.5 18.6 11.4C18 15.4 13.8 18.8 9.2 18.4C7.2 18.2 5.9 16.9 5.5 15.2Z"
            fill="#5d2320"
            stroke="#d48379"
            strokeWidth="1.5"
          />
          <ellipse cx="13.2" cy="10.8" rx="2.4" ry="1.8" fill="#dfd4c4" stroke="#8a564e" strokeWidth="1.1" />
          <path d="M8.5 13.6C10.2 14.8 12.6 15.1 15 13.8" stroke="#a65249" strokeWidth="1.2" />
        </svg>
      );

    case 'cooked_meat':
      return (
        <svg {...common}>
          <path
            d="M5.5 15.8C4.8 12.2 7.5 8.2 12.2 7.2C16 6.4 19 8.8 18.4 12.4C17.8 16 13.8 19 9.2 18.6C7.2 18.4 6 17.3 5.5 15.8Z"
            fill="#6b3416"
            stroke="#e0944c"
            strokeWidth="1.5"
          />
          <path d="M8.2 12.2L11.8 15.6M11.6 10.2L15.2 13.6" stroke="#3c1a0a" strokeWidth="1.35" />
          <path d="M9.5 5.4C9.2 4.2 10.2 3.8 10 2.8M13.5 5.2C13.2 4 14.2 3.6 14 2.6" stroke="#f5c994" strokeWidth="1.2" />
        </svg>
      );

    case 'trap_kit':
      return (
        <svg {...common}>
          <circle cx="12" cy="13.5" r="6.2" fill="#23272c" stroke="#aeb8c2" strokeWidth="1.5" />
          <path
            d="M7.5 10.5L9.2 12.2L10.8 10.2L12 12L13.2 10.2L14.8 12.2L16.5 10.5"
            stroke="#e0d8cc"
            strokeWidth="1.35"
          />
          <path d="M12 13.5V16.8M9.5 15H14.5" stroke="#b08860" strokeWidth="1.35" />
        </svg>
      );

    case 'flare':
      return (
        <svg {...common}>
          <path d="M6.5 18.5L13.6 11.4" stroke="#b8342e" strokeWidth="3.2" />
          <path d="M6.5 18.5L8.6 16.4" stroke="#6c757e" strokeWidth="3.2" />
          <path d="M14.2 10.8L16.2 8.8" stroke="#ffd7cf" strokeWidth="1.8" />
          <path
            d="M16 5V7.4M19.5 8.5H17.1M18.6 5.9L16.8 7.7M13.5 6.2L14.8 7.8M18.2 11.6L16.7 10.2"
            stroke="#ff5c4d"
            strokeWidth="1.35"
          />
        </svg>
      );

    case 'arrow':
      return (
        <svg {...common}>
          <path d="M5.5 18.5L18.5 5.5" stroke="#c8b496" strokeWidth="1.7" />
          <path d="M14.5 5.5H18.5V9.5" stroke="#b5c1cc" strokeWidth="1.6" />
          <path d="M5.5 15.5L8.5 18.5M8.2 12.8L11.2 15.8" stroke="#9aa4ae" strokeWidth="1.3" />
        </svg>
      );

    case 'healing_salve':
      return (
        <svg {...common}>
          {/* Stoppered glass vial */}
          <path d="M10 4.5H14M10.8 4.5V7.6L6.8 13.8C6 15.2 6.5 18.8 9 19.5H15C17.5 18.8 18 15.2 17.2 13.8L13.2 7.6V4.5" fill="#1d2922" stroke="#9cb59c" strokeWidth="1.5" />
          <path d="M8.1 15.2H15.9" stroke="#789675" strokeWidth="1.4" />
          <path d="M12 12.2V16.8M9.8 14.5H14.2" stroke="#d9e5d6" strokeWidth="1.3" />
        </svg>
      );

    case 'berry':
      return (
        <svg {...common}>
          {/* Mountain lingonberry / winter hawthorn sprig */}
          <path d="M12 5.5C12 9 10.5 11 8.5 13" stroke="#7c8f73" strokeWidth="1.45" />
          <path d="M12 5.5C13.5 8 15.5 9.8 16.2 12.5" stroke="#7c8f73" strokeWidth="1.45" />
          <path d="M12 6C14.8 4.8 16.5 5.6 17.4 7.4C15.1 7.9 13.5 7.4 12 6Z" fill="#526a50" stroke="#89a384" strokeWidth="1.15" />
          <circle cx="8.3" cy="15.2" r="2.9" fill="#5e2421" stroke="#b9635b" strokeWidth="1.4" />
          <circle cx="15.6" cy="14.6" r="2.7" fill="#5e2421" stroke="#b9635b" strokeWidth="1.4" />
          <circle cx="12.2" cy="17.8" r="2.6" fill="#702b27" stroke="#c8746b" strokeWidth="1.4" />
        </svg>
      );

    case 'cooked_berry':
      return (
        <svg {...common}>
          <path d="M5.5 14.2H18.5C17.8 17.6 15.2 19.2 12 19.2C8.8 19.2 6.2 17.6 5.5 14.2Z" fill="#3a2519" stroke="#d4965b" strokeWidth="1.45" />
          <circle cx="9.2" cy="13.2" r="2.1" fill="#9a2f22" stroke="#f09a5c" strokeWidth="1.15" />
          <circle cx="14.5" cy="13.0" r="2.1" fill="#8b291f" stroke="#f09a5c" strokeWidth="1.15" />
          <circle cx="12.0" cy="11.6" r="2.0" fill="#b43c24" stroke="#f6ba77" strokeWidth="1.15" />
          <path d="M9.6 7.8C9.3 6.6 10.3 6 10 4.8M14.2 7.6C13.9 6.4 14.9 5.8 14.6 4.6" stroke="#f5d0a1" strokeWidth="1.2" />
        </svg>
      );

    case 'ration':
      return (
        <svg {...common}>
          <path d="M5 8.5L12 5L19 8.5V16L12 19.5L5 16Z" fill="#30261b" stroke="#cfb27a" strokeWidth="1.5" />
          <path d="M5 8.5L12 12L19 8.5M12 12V19.5" stroke="#927850" strokeWidth="1.25" />
          <path d="M8 9.5L12 7.5L16 9.5" stroke="#e4d3a9" strokeWidth="1.1" />
        </svg>
      );

    case 'wall_kit':
      return (
        <svg {...common}>
          {/* Timber palisade stakes */}
          <path d="M6 19V7.5L7.8 5L9.6 7.5V19" fill="#2b2119" stroke="#b3926e" strokeWidth="1.45" />
          <path d="M10.2 19V6.5L12 4L13.8 6.5V19" fill="#2b2119" stroke="#c4a37d" strokeWidth="1.45" />
          <path d="M14.4 19V7.5L16.2 5L18 7.5V19" fill="#2b2119" stroke="#b3926e" strokeWidth="1.45" />
          <path d="M4.8 11.5H19.2M4.8 15.8H19.2" stroke="#8e9aa6" strokeWidth="1.5" />
        </svg>
      );

    case 'tower_kit':
      return (
        <svg {...common}>
          {/* Watchtower brazier */}
          <path d="M8 20L9.8 11H14.2L16 20" stroke="#a68663" strokeWidth="1.55" />
          <path d="M7 11H17L15.6 8.2H8.4Z" fill="#2a2d32" stroke="#b4bec8" strokeWidth="1.4" />
          <path d="M12 8C13.6 6.8 13.7 4.8 12 3.5C10.3 4.8 10.4 6.8 12 8Z" fill="#c76929" stroke="#ebb26d" strokeWidth="1.15" />
          <path d="M9.1 15.5H14.9" stroke="#856b4e" strokeWidth="1.4" />
        </svg>
      );

    case 'tent_kit':
      return (
        <svg {...common}>
          <path d="M4 18.5L12 5.5L20 18.5Z" fill="#252c26" stroke="#b9c3b8" strokeWidth="1.55" />
          <path d="M12 5.5V18.5M9.5 18.5L12 13L14.5 18.5" stroke="#8d9b8d" strokeWidth="1.4" />
          <path d="M3 18.5H21" stroke="#8b96a0" strokeWidth="1.4" />
        </svg>
      );

    case 'shelter_kit':
      return (
        <svg {...common}>
          {/* Slanted Carpathian pine-bough lean-to */}
          <path d="M4.5 18.5L14.2 6.8L19.5 18.5" fill="#1e3124" stroke="#86b38e" strokeWidth="1.55" />
          <path d="M14.2 6.8V18.5" stroke="#b89066" strokeWidth="1.65" />
          <path d="M6.5 16L13.6 7.6M8.8 17.2L14 11.2" stroke="#60896a" strokeWidth="1.25" />
          <path d="M3.5 18.5H20.5" stroke="#9aa6b2" strokeWidth="1.35" />
        </svg>
      );

    case 'wood':
      return (
        <svg {...common}>
          {/* Split stacked timber logs */}
          <rect x="4.5" y="12.2" width="15" height="6.2" rx="2.2" fill="#2c2017" stroke="#b08860" strokeWidth="1.5" />
          <ellipse cx="17.2" cy="15.3" rx="2" ry="3.1" fill="#463222" stroke="#cfa980" strokeWidth="1.35" />
          <path d="M6.8 12L8.4 7.2H16.4L14.8 12" fill="#241a13" stroke="#9e7a55" strokeWidth="1.45" />
          <path d="M7.5 15.3H13.2" stroke="#7c5d41" strokeWidth="1.2" />
        </svg>
      );

    case 'stone':
      return (
        <svg {...common}>
          {/* Faceted Carpathian granite */}
          <path
            d="M4.8 16.8L7.2 8.8L13.5 5.8L19.2 10.4L18.4 17.4L10.6 18.6Z"
            fill="#282f36"
            stroke="#9eabba"
            strokeWidth="1.55"
          />
          <path d="M7.2 8.8L12.6 12.2L19.2 10.4M12.6 12.2L10.6 18.6" stroke="#6c7885" strokeWidth="1.2" />
        </svg>
      );

    case 'leather':
      return (
        <svg {...common}>
          <path d="M7 5.5L16.5 4.5L19 8L17 18.5L8 19.5L5 15Z" fill="#35261d" stroke="#bd9169" strokeWidth="1.5" />
          <path d="M8 8L16 7M7.5 13L16.8 11.8M9 17L15.5 16.2" stroke="#77543d" strokeWidth="1.1" />
        </svg>
      );

    case 'coal':
      return (
        <svg {...common}>
          <path d="M5 14L7.5 7.5L13 5L19 9L18 16L12.5 19L6.5 17Z" fill="#292c30" stroke="#9299a1" strokeWidth="1.5" />
          <path d="M7.5 7.5L11 12L19 9M11 12L12.5 19" stroke="#555d65" strokeWidth="1.2" />
        </svg>
      );

    case 'warm_cloak':
      return (
        <svg {...common}>
          <path d="M8.5 5.5L12 7.5L15.5 5.5L19 8L17.5 19H6.5L5 8Z" fill="#30241c" stroke="#bf9874" strokeWidth="1.5" />
          <path d="M8.5 5.5L9.2 11L12 13L14.8 11L15.5 5.5M9 17H15" stroke="#806249" strokeWidth="1.25" />
        </svg>
      );

    case 'wolf_pelt':
      return (
        <svg {...common}>
          <path
            d="M8.5 5.5L12 4.5L15.5 5.5L17.8 9.2L16.2 12.8L18 17.5L14.2 19.2L12 17.6L9.8 19.2L6 17.5L7.8 12.8L6.2 9.2Z"
            fill="#2b2826"
            stroke="#bfb4a5"
            strokeWidth="1.45"
          />
          <path d="M12 6.8V15.5M9.5 10.2L12 11.8L14.5 10.2" stroke="#7c7268" strokeWidth="1.2" />
        </svg>
      );

    case 'fang':
      return (
        <svg {...common}>
          <path
            d="M7.2 5.2C11.8 5.2 16.8 9.5 17.5 19C12.2 16.8 8.4 12.8 7.2 5.2Z"
            fill="#322f2b"
            stroke="#e4dac8"
            strokeWidth="1.55"
          />
          <path d="M9.6 7.8C11.6 9.6 13.8 12.2 15.1 15.6" stroke="#b3a692" strokeWidth="1.15" />
        </svg>
      );

    case 'iron_scrap':
      return (
        <svg {...common}>
          <path
            d="M5 14.5L9.2 7.5H16.8L19 11.5L14.8 17.5H7.2Z"
            fill="#262e36"
            stroke="#9fb0c0"
            strokeWidth="1.55"
          />
          <path d="M9.2 7.5L11.4 13.5H17.6M11.4 13.5L7.2 17.5" stroke="#6d7c8a" strokeWidth="1.25" />
        </svg>
      );

    case 'ancient_rune':
      return (
        <svg {...common}>
          <polygon
            points="12,3.5 19,7.6 19,16.4 12,20.5 5,16.4 5,7.6"
            fill="#1e2932"
            stroke="#8cb0c7"
            strokeWidth="1.5"
          />
          <path d="M12 6.8V17.2M9.2 9.4L14.8 13.4M14.8 9.2L12 11.4" stroke="#cde2f0" strokeWidth="1.35" />
        </svg>
      );
  }
};
