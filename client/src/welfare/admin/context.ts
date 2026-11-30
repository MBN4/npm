import { createContext, useContext } from 'react';

export interface Me {
  user: { id: number; username: string; fullName: string; roleName: string };
  permissions: string[];
}

export interface WelfareCtx {
  me: Me;
  can: (perm: string) => boolean;
  toast: (msg: string, tone?: 'success' | 'danger' | 'info') => void;
  refreshBadges: () => void;
}

export const Ctx = createContext<WelfareCtx | null>(null);
export const useWelfare = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error('Welfare context missing');
  return c;
};
