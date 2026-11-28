'use client';

import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { Avatar } from '@/components/ui/avatar';

type BureauMember = { id: string; firstName: string; lastName: string; avatarUrl?: string | null; bureauPost: string };

/** Qui fait partie du bureau, et à quel poste : visible par tous les membres. */
export function BureauCard() {
  const { data } = useQuery({ queryKey: ['members', 'bureau'], queryFn: () => api.get<BureauMember[]>('/members/bureau') });
  if (!data?.length) return null;
  return (
    <div className="card mt-6 animate-fade-up p-6">
      <h2 className="mb-4 font-display text-lg font-semibold text-ink-900">🤝 Le bureau</h2>
      <ul className="grid gap-3 sm:grid-cols-2">
        {data.map((m) => (
          <li key={m.id} className="flex items-center gap-3 rounded-xl bg-mims-50/60 p-3">
            <Avatar firstName={m.firstName} lastName={m.lastName} avatarUrl={m.avatarUrl} size="sm" />
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-ink-900">{m.firstName} {m.lastName}</p>
              <span className="mt-0.5 inline-flex rounded-full bg-mims-700 px-2 py-0.5 text-[10px] font-semibold text-white">{m.bureauPost}</span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
