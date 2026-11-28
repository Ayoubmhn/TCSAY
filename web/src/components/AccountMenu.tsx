import { useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useI18n } from '../lib/i18n';
import { IconLogout, IconMore, IconSettings } from './ui/Icons';

/**
 * Bouton ⋮ de la carte du compte (menu latéral) : ouvre une petite liste au-dessus de la carte,
 * « Paramètres » puis « Déconnexion » en rouge. Se ferme au clic ailleurs, avec Échap ou après un choix.
 */
export function AccountMenu({ onNavigate, onLogout }: { onNavigate?: () => void; onLogout: () => void }) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', down);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', down);
      document.removeEventListener('keydown', key);
    };
  }, [open]);

  const row = 'flex w-full items-center gap-3 rounded-[16px] px-3.5 py-3 text-start text-[15px] font-medium hover:bg-fld focus-visible:bg-fld';
  return (
    <div ref={box} className="flex-none">
      <button
        type="button"
        aria-label={t('Mon compte')}
        title={t('Mon compte')}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
        className={`grid h-10 w-10 place-items-center rounded-[14px] ${open ? 'bg-btn text-fg' : 'text-mut hover:bg-fld hover:text-fg'}`}
      >
        <IconMore size={22} />
      </button>
      {open && (
        <div id={id} role="menu" className="absolute inset-x-0 bottom-[calc(100%+8px)] z-10 rounded-[22px] border-[1.5px] border-line bg-card p-1.5">
          <button
            type="button"
            role="menuitem"
            className={`${row} text-fg`}
            onClick={() => {
              setOpen(false);
              onNavigate?.();
              navigate('/parametres');
            }}
          >
            <IconSettings />
            {t('Paramètres')}
          </button>
          <div className="mx-2.5 h-px bg-line" />
          <button type="button" role="menuitem" className={`${row} text-[#e5484d]`} onClick={onLogout}>
            <IconLogout />
            {t('Déconnexion')}
          </button>
        </div>
      )}
    </div>
  );
}
