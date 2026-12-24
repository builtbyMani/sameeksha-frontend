import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  RAMESH_BASELINE_BRANDS,
  RAMESH_PATIENT,
} from '../data/ramesh';
import {
  buildOfflineFallbackEvaluation,
  type NormalizedEvaluation,
  type NormalizedHealth,
  type ParsedApiError,
} from '../lib/apiAdapter';
import {
  evaluateRegimenApi,
  fetchBackendHealth,
  getDefaultApiBaseUrl,
  normalizeBaseUrl,
} from '../lib/apiClient';
import { lookupOverlayEntry, type SearchItem } from '../lib/fuzzySearch';
import type { VoiceLastScan } from '../lib/voiceLogic';

export interface TopicalNotice {
  brand: string;
  sourceLabel: string;
  saltsText: string;
  note: string;
}

interface AppContextValue {
  apiBaseUrl: string;
  setApiBaseUrl: (url: string) => void;
  health: NormalizedHealth;
  refreshHealth: () => Promise<void>;
  addedStrips: string[];
  topicalNotices: TopicalNotice[];
  egfr: number;
  potassium: number;
  setEgfr: (val: number) => void;
  toggleStrip: (name: string) => void;
  addStrip: (name: string) => void;
  removeStrip: (name: string) => void;
  resetBaseline: () => void;
  evaluation: NormalizedEvaluation;
  evalLoading: boolean;
  evalError: ParsedApiError | null;
  lastScan: VoiceLastScan | null;
  setLastScan: (scan: VoiceLastScan | null) => void;
  addTopicalNoticeFromItem: (item: SearchItem) => void;
  clearTopicalNotice: (brand: string) => void;
}

const INITIAL_HEALTH: NormalizedHealth = {
  reachable: false,
  status: 'offline',
  ddinterLoaded: false,
  ddinterUniquePairs: null,
  ddinterRows: null,
  engineVersion: null,
  warmupStatus: null,
  ocrStatus: 'unknown',
  ocrAvailable: null,
  matcherProvenance: null,
  lexiconLoaded: false,
  lexiconCount: null,
  disclaimer: 'Checking connection...',
};

const AppContext = createContext<AppContextValue | null>(null);

export function AppStateProvider({ children }: { children: React.ReactNode }) {
  const [apiBaseUrl, setApiBaseUrlState] = useState<string>(() => getDefaultApiBaseUrl());
  const [health, setHealth] = useState<NormalizedHealth>(INITIAL_HEALTH);
  const [addedStrips, setAddedStrips] = useState<string[]>([]);
  const [topicalNotices, setTopicalNotices] = useState<TopicalNotice[]>([]);
  const [egfr, setEgfr] = useState<number>(RAMESH_PATIENT.defaultLabs.egfr);
  const [potassium] = useState<number>(RAMESH_PATIENT.defaultLabs.potassium);
  const [evaluation, setEvaluation] = useState<NormalizedEvaluation>(() =>
    buildOfflineFallbackEvaluation(
      RAMESH_BASELINE_BRANDS,
      [],
      RAMESH_PATIENT.defaultLabs,
      true
    )
  );
  const [evalLoading, setEvalLoading] = useState(false);
  const [evalError, setEvalError] = useState<ParsedApiError | null>(null);
  // Real scan state ONLY — starts null; never fake a pre-confirmed scan.
  const [lastScan, setLastScan] = useState<VoiceLastScan | null>(null);
  const reqSeq = useRef(0);

  const setApiBaseUrl = useCallback((url: string) => {
    setApiBaseUrlState(normalizeBaseUrl(url));
  }, []);

  const refreshHealth = useCallback(async () => {
    const next = await fetchBackendHealth(apiBaseUrl);
    setHealth(next);
  }, [apiBaseUrl]);

  useEffect(() => {
    void refreshHealth();
  }, [refreshHealth]);

  useEffect(() => {
    const seq = ++reqSeq.current;
    setEvalLoading(true);
    setEvalError(null);
    const timer = setTimeout(async () => {
      const { evaluation: next, error } = await evaluateRegimenApi(apiBaseUrl, {
        caseId: RAMESH_PATIENT.caseId,
        baseline: RAMESH_BASELINE_BRANDS,
        additions: addedStrips,
        labs: {
          egfr,
          potassium,
          age: RAMESH_PATIENT.defaultLabs.age,
        },
        baselineReviewed: true,
      });
      if (seq !== reqSeq.current) return;
      setEvaluation(next);
      setEvalError(error);
      setEvalLoading(false);
    }, 80);
    return () => clearTimeout(timer);
  }, [apiBaseUrl, addedStrips, egfr, potassium]);

  const addTopicalNoticeFromItem = useCallback((item: SearchItem) => {
    const saltsText = item.salts.length
      ? item.salts.map((s) => s.note || s.inn).join('; ')
      : 'Applied on skin';
    setTopicalNotices((prev) => {
      if (prev.some((n) => n.brand.toLowerCase() === item.name.toLowerCase())) return prev;
      return [
        ...prev,
        {
          brand: item.name,
          sourceLabel: 'Applied on skin',
          saltsText,
          note:
            item.note ||
            'Applied on skin rather than swallowed.',
        },
      ];
    });
    setLastScan({
      brand: item.name,
      status: 'TOPICAL_NOT_SYSTEMIC',
      confirmed: true,
    });
  }, []);

  const clearTopicalNotice = useCallback((brand: string) => {
    setTopicalNotices((prev) => prev.filter((n) => n.brand.toLowerCase() !== brand.toLowerCase()));
    setLastScan((prev) =>
      prev && prev.brand.toLowerCase() === brand.toLowerCase() ? null : prev
    );
  }, []);

  const addStrip = useCallback(
    (name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      const overlay = lookupOverlayEntry(trimmed);
      if (overlay && !overlay.systemic) {
        addTopicalNoticeFromItem(overlay);
        return;
      }
      setAddedStrips((prev) =>
        prev.some((s) => s.toLowerCase() === trimmed.toLowerCase()) ? prev : [...prev, trimmed]
      );
      setLastScan({
        brand: trimmed,
        status: 'CONFIRMED',
        confirmed: true,
      });
    },
    [addTopicalNoticeFromItem]
  );

  const removeStrip = useCallback((name: string) => {
    setAddedStrips((prev) => prev.filter((s) => s.toLowerCase() !== name.toLowerCase()));
    setLastScan((prev) =>
      prev && prev.brand.toLowerCase() === name.toLowerCase() ? null : prev
    );
  }, []);

  const toggleStrip = useCallback(
    (name: string) => {
      const overlay = lookupOverlayEntry(name);
      if (overlay && !overlay.systemic) {
        const exists = topicalNotices.some(
          (n) => n.brand.toLowerCase() === overlay.name.toLowerCase()
        );
        if (exists) {
          clearTopicalNotice(overlay.name);
        } else {
          addTopicalNoticeFromItem(overlay);
        }
        return;
      }
      const exists = addedStrips.some(
        (s) => s.toLowerCase() === name.toLowerCase()
      );
      if (exists) {
        removeStrip(name);
      } else {
        addStrip(name);
      }
    },
    [topicalNotices, addedStrips, clearTopicalNotice, addTopicalNoticeFromItem, removeStrip, addStrip]
  );

  const resetBaseline = useCallback(() => {
    setAddedStrips([]);
    setTopicalNotices([]);
    setEgfr(RAMESH_PATIENT.defaultLabs.egfr);
    setLastScan(null);
  }, []);

  return (
    <AppContext.Provider
      value={{
        apiBaseUrl,
        setApiBaseUrl,
        health,
        refreshHealth,
        addedStrips,
        topicalNotices,
        egfr,
        potassium,
        setEgfr,
        toggleStrip,
        addStrip,
        removeStrip,
        resetBaseline,
        evaluation,
        evalLoading,
        evalError,
        lastScan,
        setLastScan,
        addTopicalNoticeFromItem,
        clearTopicalNotice,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useAppState(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useAppState must be used inside AppStateProvider');
  return ctx;
}
