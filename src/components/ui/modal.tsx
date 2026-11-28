'use client';

import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { XIcon } from './icons';

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  maxWidth = 'max-w-lg',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: React.ReactNode;
  maxWidth?: string;
}) {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    if (!open) return;
    document.addEventListener('keydown', onKey);
    // La page derrière ne doit pas défiler pendant qu'une fenêtre est ouverte.
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, [open, onClose]);

  if (!open || typeof document === 'undefined') return null;

  // Rendue directement dans <body> : une animation de la page (transform, filtre) ne
  // peut plus servir de cadre à la fenêtre et la décaler vers le bas de la liste.
  return createPortal(
    // Fenêtre centrée sur tous les écrans, avec une marge sur les côtés en mobile.
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
      <div className="absolute inset-0 animate-fade-in bg-ink-900/50 backdrop-blur-sm" onClick={onClose} />
      <div
        className={`relative max-h-[calc(100dvh-2rem)] w-full ${maxWidth} animate-scale-in overflow-y-auto overscroll-contain rounded-2xl bg-white p-6 shadow-lift sm:p-7`}
      >
        <button
          onClick={onClose}
          className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full text-ink-500 hover:bg-mist-200"
          aria-label="Fermer"
        >
          <XIcon width={16} height={16} />
        </button>
        <h2 className="pr-10 font-display text-xl font-semibold text-ink-900">{title}</h2>
        {description && <p className="mt-1.5 text-sm text-ink-500">{description}</p>}
        <div className="mt-5">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
