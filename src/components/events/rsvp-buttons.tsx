'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { api, ApiError } from '@/lib/api-client';
import { isQueued } from '@/lib/offline-queue';
import { CheckIcon, XIcon } from '@/components/ui/icons';
import { formatDate } from '@/lib/format';

/** `repeatDate` : date de cette occurrence d'un événement répété (la réponse ne vaut que pour elle). */
export function RsvpButtons({ eventId, mine, title, repeatDate }: { eventId: string; mine?: string; title?: string; repeatDate?: string }) {
  const queryClient = useQueryClient();
  const respond = useMutation({
    mutationFn: (response: 'PRESENT' | 'ABSENT') =>
      api.offline.post(`/events/${eventId}/participation`, { response }, `${response === 'PRESENT' ? 'Je serai là' : 'Pas dispo'}${title ? ` — ${title}` : ''}`),
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['events'] });
      if (isQueued(res)) toast('Pas de réseau : enregistré sur ton téléphone, ce sera envoyé dès que la connexion revient.', { icon: '🕓', duration: 6000 });
      else toast.success("C'est noté 👍");
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : "Ta réponse n'a pas pu être enregistrée."),
  });

  return (
    <div>
    <div className="grid grid-cols-2 gap-2">
      <button
        onClick={() => respond.mutate('PRESENT')}
        disabled={respond.isPending}
        aria-pressed={mine === 'PRESENT'}
        className={`btn-secondary ${mine === 'PRESENT' ? '!bg-emerald-600 !text-white !ring-0' : ''}`}
      >
        <CheckIcon width={16} height={16} /> Je serai là
      </button>
      <button
        onClick={() => respond.mutate('ABSENT')}
        disabled={respond.isPending}
        aria-pressed={mine === 'ABSENT'}
        className={`btn-secondary ${mine === 'ABSENT' ? '!bg-rose-600 !text-white !ring-0' : ''}`}
      >
        <XIcon width={16} height={16} /> Pas dispo
      </button>
      </div>
      {repeatDate && (
        <p className="mt-2 text-xs text-ink-500">
          🔁 Ta réponse vaut seulement pour le {formatDate(repeatDate, { weekday: 'long', day: 'numeric', month: 'long' })}. Tu répondras à part pour les mois suivants.
        </p>
      )}
    </div>
  );
}
