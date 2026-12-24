import React, { createContext, useContext, useState, useEffect } from 'react';
import { prewarmMasterDataCache, invalidateApiCache } from '../utils/apiCache';
import {
  StoredAuthUser,
  initializeAuthSessionOnBoot,
  getStoredAuthUser,
  setStoredAuthUser,
  clearStoredAuthSession,
  getStoredBranchId
} from '../utils/authStorage';

type AuthUser = StoredAuthUser;

interface AuthContextType {
  user: AuthUser | null;
  globalBranchId: string | null;
  login: (userData: AuthUser) => void;
  logout: () => void;
  switchBranch: (branchID: number, branchName: string) => Promise<boolean>;
  markPasswordChanged: () => void;
  updateBusinessDate: (newDate: string) => void;
  updateFinancialYear: (financialYearID: number, financialYearCode: string) => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const isStandaloneReportTab = (): boolean => {
  try {
    return (
      typeof window !== 'undefined' &&
      (new URLSearchParams(window.location.search).get('standalone') === '1' ||
        sessionStorage.getItem('cbs_standalone_report_tab') === '1')
    );
  } catch {
    return false;
  }
};

const broadcastSessionMessage = (payload: Record<string, unknown>) => {
  try {
    const channel = new BroadcastChannel('smart_banking_session_sync');
    channel.postMessage(payload);
    channel.close();
  } catch (_) {}
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<AuthUser | null>(() => {
    initializeAuthSessionOnBoot();
    const parsed = getStoredAuthUser();
    if (parsed) {
      setStoredAuthUser(parsed, false);
      return parsed;
    }
    return null;
  });

  const login = (userData: AuthUser) => {
    setUser(userData);
    setStoredAuthUser(userData, true);
    prewarmMasterDataCache();
    broadcastSessionMessage({ type: 'SESSION_UPDATED', user: userData });
  };

  const logout = () => {
    setUser(null);
    clearStoredAuthSession(false);
    invalidateApiCache('/api/');
    try {
      window.history.replaceState(null, '', '/');
    } catch (_) {}
    broadcastSessionMessage({ type: 'LOGOUT' });
  };

  const switchBranch = async (branchID: number, branchName: string): Promise<boolean> => {
    try {
      const token = user?.token;
      if (!token) return false;

      const res = await fetch('/api/Auth/switch-branch', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({ targetBranchID: branchID })
      });

      if (!res.ok) {
        const errorText = await res.text();
        console.error("Failed to switch branch:", errorText);
        return false;
      }

      const data = await res.json();
      const updatedUser: AuthUser = {
        ...user!,
        token: data.token || user!.token,
        branchID: data.branchID || branchID,
        branchName: data.branchName || branchName,
        businessDate: data.businessDate || user!.businessDate
      };

      setUser(updatedUser);
      setStoredAuthUser(updatedUser, false);
      invalidateApiCache('/api/');
      prewarmMasterDataCache();
      broadcastSessionMessage({ type: 'SESSION_UPDATED', user: updatedUser });
      try {
        window.dispatchEvent(new CustomEvent('globalBranchChange', { detail: { branchId: branchID.toString() } }));
      } catch (_) {}

      return true;
    } catch (err) {
      console.error("Error switching branch:", err);
      return false;
    }
  };

  const markPasswordChanged = () => {
    setUser((prevUser) => {
      if (!prevUser) return null;
      const updatedUser = {
        ...prevUser,
        requirePasswordChange: false
      };
      setStoredAuthUser(updatedUser, false);
      return updatedUser;
    });
  };

  const updateBusinessDate = (newDate: string) => {
    if (!newDate) return;
    const cleanDate = newDate.split('T')[0];
    setUser((prevUser) => {
      if (!prevUser) return null;
      const updatedUser = {
        ...prevUser,
        businessDate: cleanDate
      };
      setStoredAuthUser(updatedUser, false);
      return updatedUser;
    });
  };

  const updateFinancialYear = (financialYearID: number, financialYearCode: string) => {
    if (!financialYearCode) return;
    setUser((prevUser) => {
      if (!prevUser) return null;
      const updatedUser = {
        ...prevUser,
        financialYearID: financialYearID || prevUser.financialYearID,
        financialYearCode
      };
      setStoredAuthUser(updatedUser, false);
      return updatedUser;
    });
  };

  useEffect(() => {
    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel('smart_banking_session_sync');
      channel.onmessage = (event) => {
        if (!event?.data) return;
        if (event.data.type === 'SESSION_UPDATED' && event.data.user?.token) {
          setStoredAuthUser(event.data.user, false);
          invalidateApiCache('/api/');
          setUser(event.data.user);
          return;
        }
        if (event.data.type === 'LOGOUT') {
          // Keep standalone report tabs open even when the main tab logs out
          if (isStandaloneReportTab()) {
            return;
          }
          clearStoredAuthSession(false);
          invalidateApiCache('/api/');
          setUser(null);
        }
      };
    } catch (_) {}

    const handleUnauthorized = () => {
      logout();
    };
    window.addEventListener('auth-unauthorized', handleUnauthorized);

    return () => {
      window.removeEventListener('auth-unauthorized', handleUnauthorized);
      if (channel) {
        channel.close();
      }
    };
  }, []);

  const globalBranchId = user?.branchID
    ? user.branchID.toString()
    : getStoredBranchId();

  return (
    <AuthContext.Provider value={{ user, globalBranchId, login, logout, switchBranch, markPasswordChanged, updateBusinessDate, updateFinancialYear }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

export const useBusinessDate = (): string => {
  const context = useContext(AuthContext);
  return context?.user?.businessDate 
    ? context.user.businessDate.split('T')[0] 
    : new Date().toISOString().split('T')[0];
};

