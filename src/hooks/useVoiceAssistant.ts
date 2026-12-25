import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking } from 'react-native';
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioPlayer,
  useAudioRecorder,
} from 'expo-audio';
import { File } from 'expo-file-system';
import * as Speech from 'expo-speech';
import {
  fetchVoiceHealth,
  prewarmVoice,
  queryVoiceApi,
  synthesizeVoiceApi,
  transcribeVoiceApi,
} from '../lib/voiceClient';
import {
  buildVoiceCacheKey,
  formatVoiceProvider,
  getFreshVoiceCacheEntry,
  setVoiceCacheEntry,
  VOICE_CHIPS,
  VOICE_MAX_AUDIO_BYTES,
  VOICE_MAX_RECORD_MS,
  VOICE_TTS_RACE_MS,
  type VoiceHealth,
  type VoiceLabs,
  type VoiceLanguage,
  type VoiceLastScan,
  type VoiceQueryResponse,
} from '../lib/voiceLogic';

export type VoicePhase = 'idle' | 'listening' | 'checking' | 'speaking';

interface UseVoiceAssistantOptions {
  apiBaseUrl: string;
  regimenBrands: string[];
  lastScan: VoiceLastScan | null;
  labs: VoiceLabs;
  onRequireConfirm?: () => void;
}

const INITIAL_HEALTH: VoiceHealth = {
  reachable: false,
  sttProvider: null,
  ttsProvider: null,
  sttAvailable: false,
  ttsAvailable: false,
  degraded: true,
  status: 'unknown',
  checkedAtMs: null,
};

export function useVoiceAssistant({
  apiBaseUrl,
  regimenBrands,
  lastScan,
  labs,
  onRequireConfirm,
}: UseVoiceAssistantOptions) {
  const [language, setLanguageState] = useState<VoiceLanguage>('en-IN');
  const [phase, setPhase] = useState<VoicePhase>('idle');
  const [transcript, setTranscript] = useState<string>('');
  const [answer, setAnswer] = useState<VoiceQueryResponse | null>(null);
  const [providerBadge, setProviderBadge] = useState<string | null>(null);
  const [errorNote, setErrorNote] = useState<string | null>(null);
  const [health, setHealth] = useState<VoiceHealth>(INITIAL_HEALTH);
  const [permissionBlocked, setPermissionBlocked] = useState(false);

  const player = useAudioPlayer(null);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);

  const cacheRef = useRef<Map<string, VoiceQueryResponse>>(new Map());
  const playGenRef = useRef(0);
  const recordGenRef = useRef(0);
  const queryAbortRef = useRef<AbortController | null>(null);
  const sttAbortRef = useRef<AbortController | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const playbackSubRef = useRef<{ remove: () => void } | null>(null);
  const playbackSafetyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const maxRecordTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const recordingActiveRef = useRef(false);
  const submittingRef = useRef(false);

  const clearPlaybackHandles = useCallback(() => {
    if (playbackSubRef.current) {
      try {
        playbackSubRef.current.remove();
      } catch {
        // Subscription may already be removed.
      }
      playbackSubRef.current = null;
    }
    if (playbackSafetyTimerRef.current) {
      clearTimeout(playbackSafetyTimerRef.current);
      playbackSafetyTimerRef.current = null;
    }
  }, []);

  const cancelSpeech = useCallback(() => {
    playGenRef.current += 1;
    ttsAbortRef.current?.abort();
    ttsAbortRef.current = null;
    clearPlaybackHandles();
    try {
      player.pause();
    } catch {
      // Player may already be stopped/released.
    }
    void Speech.stop().catch(() => {});
  }, [clearPlaybackHandles, player]);

  const stopRecordingTimer = useCallback(() => {
    if (maxRecordTimerRef.current) {
      clearTimeout(maxRecordTimerRef.current);
      maxRecordTimerRef.current = null;
    }
  }, []);

  const cancelActiveRecording = useCallback(() => {
    stopRecordingTimer();
    recordGenRef.current += 1;
    sttAbortRef.current?.abort();
    sttAbortRef.current = null;
    submittingRef.current = false;
    if (recordingActiveRef.current) {
      recordingActiveRef.current = false;
      void recorder.stop().catch(() => {});
    }
  }, [recorder, stopRecordingTimer]);

  // Prewarm + initial health check on mount / baseUrl change (no dead 25s background poll).
  useEffect(() => {
    mountedRef.current = true;
    void prewarmVoice(apiBaseUrl);
    void fetchVoiceHealth(apiBaseUrl).then((h) => {
      if (mountedRef.current) setHealth(h);
    });
    return () => {
      mountedRef.current = false;
      stopRecordingTimer();
      queryAbortRef.current?.abort();
      sttAbortRef.current?.abort();
      cancelSpeech();
      if (recordingActiveRef.current) {
        recordingActiveRef.current = false;
        void recorder.stop().catch(() => {});
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiBaseUrl]);

  const regimenKey = regimenBrands.join(',');
  const scanBrand = lastScan?.brand ?? null;
  const scanStatus = lastScan?.status ?? null;
  const scanConfirmed = lastScan?.confirmed ?? null;
  const scanTier = lastScan?.tier;
  const labEgfr = labs.egfr;
  const labPotassium = labs.potassium;
  const labInr = labs.inr;

  // Prefetch the 3 locked chip answers whenever primitive state or language changes
  useEffect(() => {
    const controller = new AbortController();
    const stableBrands = regimenKey ? regimenKey.split(',') : [];
    const stableScan: VoiceLastScan | null =
      scanBrand && scanStatus && scanConfirmed !== null
        ? {
            brand: scanBrand,
            status: scanStatus,
            confirmed: scanConfirmed,
            ...(scanTier ? { tier: scanTier } : {}),
          }
        : null;
    const stableLabs: VoiceLabs = {
      egfr: labEgfr,
      potassium: labPotassium,
      ...(labInr !== undefined ? { inr: labInr } : {}),
    };
    const chips = VOICE_CHIPS[language];
    for (const chip of chips) {
      const key = buildVoiceCacheKey({
        transcript: chip.transcript,
        language,
        regimenBrands: stableBrands,
        lastScan: stableScan,
        labs: stableLabs,
      });
      if (cacheRef.current.has(key)) continue;
      void queryVoiceApi(apiBaseUrl, {
        transcript: chip.transcript,
        language,
        regimenBrands: stableBrands,
        lastScan: stableScan,
        labs: stableLabs,
        signal: controller.signal,
      }).then((res) => {
        if (res.data && !controller.signal.aborted) {
          setVoiceCacheEntry(cacheRef.current, key, res.data);
        }
      });
    }
    return () => controller.abort();
  }, [
    apiBaseUrl,
    language,
    regimenKey,
    scanBrand,
    scanStatus,
    scanConfirmed,
    scanTier,
    labEgfr,
    labPotassium,
    labInr,
  ]);

  const speakWithRace = useCallback(
    async (text: string, lang: VoiceLanguage) => {
      cancelSpeech();
      const myGen = playGenRef.current;
      const trimmed = text.trim().slice(0, 600);
      if (!trimmed) return;

      if (mountedRef.current) setPhase('speaking');

      const speakLocalFallback = async (reason?: string | null) => {
        if (myGen !== playGenRef.current || !mountedRef.current) return;
        if (reason) console.warn('[playback_fallback]', reason);
        setProviderBadge('Phone Voice');
        try {
          const voices = await Speech.getAvailableVoicesAsync();
          const prefix = lang.toLowerCase().split('-')[0];
          const match =
            voices.find((v) => v.language.toLowerCase() === lang.toLowerCase()) ||
            voices.find((v) => v.language.toLowerCase().startsWith(prefix));
          if (myGen !== playGenRef.current || !mountedRef.current) return;
          Speech.speak(trimmed, {
            language: match?.language || lang,
            voice: match?.identifier,
            rate: 0.94,
            onDone: () => {
              if (myGen === playGenRef.current && mountedRef.current) setPhase('idle');
            },
            onStopped: () => {
              if (myGen === playGenRef.current && mountedRef.current) setPhase('idle');
            },
            onError: (err) => {
              console.warn('[playback]', err);
              if (myGen === playGenRef.current && mountedRef.current) setPhase('idle');
            },
          });
        } catch (err) {
          console.warn('[playback]', err instanceof Error ? err.message : String(err));
          if (myGen === playGenRef.current && mountedRef.current) setPhase('idle');
        }
      };

      // ALWAYS attempt server POST /api/v1/demo/voice-tts first (never gate on stale health).
      const abort = new AbortController();
      ttsAbortRef.current = abort;
      const race = { winner: 'none' as 'none' | 'server' | 'local' };

      const timer = setTimeout(() => {
        if (race.winner !== 'none' || myGen !== playGenRef.current) return;
        race.winner = 'local';
        abort.abort();
        void speakLocalFallback(`[tts_http] exceeded ${VOICE_TTS_RACE_MS}ms`);
      }, VOICE_TTS_RACE_MS);

      try {
        const tts = await synthesizeVoiceApi(apiBaseUrl, {
          text: trimmed,
          language: lang,
          signal: abort.signal,
        });
        clearTimeout(timer);
        if (myGen !== playGenRef.current || !mountedRef.current) return;
        if (race.winner === 'local') return;
        if (!tts.uri) {
          race.winner = 'local';
          await speakLocalFallback(tts.errorDetail);
          return;
        }
        race.winner = 'server';
        setProviderBadge(formatVoiceProvider(tts.provider));
        let fellBack = false;
        const finishPlayback = () => {
          clearPlaybackHandles();
          if (myGen === playGenRef.current && mountedRef.current) setPhase('idle');
        };
        const fallbackOnPlaybackError = (msg: string) => {
          if (fellBack || myGen !== playGenRef.current || !mountedRef.current) return;
          fellBack = true;
          clearPlaybackHandles();
          try {
            player.pause();
          } catch {
            // ignore pause errors during error recovery
          }
          void speakLocalFallback(msg);
        };

        try {
          await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
          if (myGen !== playGenRef.current || !mountedRef.current) return;
          clearPlaybackHandles();
          playbackSubRef.current = player.addListener('playbackStatusUpdate', (status) => {
            if (myGen !== playGenRef.current || !mountedRef.current) {
              clearPlaybackHandles();
              return;
            }
            if (status.error) {
              console.warn('[playback]', status.error);
              fallbackOnPlaybackError(status.error);
              return;
            }
            if (status.didJustFinish) {
              finishPlayback();
            }
          });
          player.replace({ uri: tts.uri });
          player.play();
        } catch (playErr) {
          const msg = playErr instanceof Error ? playErr.message : String(playErr);
          console.warn('[playback]', msg);
          fallbackOnPlaybackError(msg);
          return;
        }
        playbackSafetyTimerRef.current = setTimeout(() => {
          finishPlayback();
        }, 30_000);
      } catch (err) {
        clearTimeout(timer);
        if (race.winner === 'none' && myGen === playGenRef.current) {
          race.winner = 'local';
          await speakLocalFallback(err instanceof Error ? err.message : String(err));
        }
      }
    },
    [apiBaseUrl, cancelSpeech, clearPlaybackHandles, player]
  );

  const runVoiceQuery = useCallback(
    async (text: string, langOverride?: VoiceLanguage) => {
      const clean = text.trim();
      if (!clean) return;
      const activeLang = langOverride || language;

      cancelActiveRecording();
      cancelSpeech();
      queryAbortRef.current?.abort();
      const abort = new AbortController();
      queryAbortRef.current = abort;

      setErrorNote(null);
      setTranscript(clean);

      const key = buildVoiceCacheKey({
        transcript: clean,
        language: activeLang,
        regimenBrands,
        lastScan,
        labs,
      });

      const cached = getFreshVoiceCacheEntry(cacheRef.current, key);
      if (cached) {
        setAnswer(cached);
        if (cached.requiresScreenConfirm) onRequireConfirm?.();
        void speakWithRace(cached.spokenText, cached.language);
        return;
      }

      setPhase('checking');
      const res = await queryVoiceApi(apiBaseUrl, {
        transcript: clean,
        language: activeLang,
        regimenBrands,
        lastScan,
        labs,
        signal: abort.signal,
      });
      if (abort.signal.aborted || !mountedRef.current) return;
      if (!res.data) {
        if (res.errorDetail) console.warn('[voice_query]', res.errorDetail);
        setPhase('idle');
        setErrorNote(
          activeLang === 'te-IN'
            ? 'ఇప్పుడు సమాధానం పొందలేకపోయాము. దయచేసి మళ్లీ ప్రయత్నించండి.'
            : 'Could not reach the voice service right now. Please try again.'
        );
        return;
      }

      setVoiceCacheEntry(cacheRef.current, key, res.data);
      // Answer card renders BEFORE TTS starts.
      setAnswer(res.data);
      if (res.data.requiresScreenConfirm) onRequireConfirm?.();
      void speakWithRace(res.data.spokenText, res.data.language);
    },
    [apiBaseUrl, cancelActiveRecording, cancelSpeech, labs, language, lastScan, onRequireConfirm, regimenBrands, speakWithRace]
  );

  const askChip = useCallback(
    (chipTranscript: string) => {
      cancelActiveRecording();
      void runVoiceQuery(chipTranscript, language);
    },
    [cancelActiveRecording, language, runVoiceQuery]
  );

  const stopAndSubmitRecording = useCallback(async () => {
    stopRecordingTimer();
    if (submittingRef.current) return;
    if (!recordingActiveRef.current) {
      setPhase('idle');
      return;
    }
    const myGen = ++recordGenRef.current;
    recordingActiveRef.current = false;
    submittingRef.current = true;
    setPhase('checking');
    setErrorNote(null);

    let uri: string | null = null;
    try {
      await recorder.stop();
      uri = recorder.uri || recorder.getStatus().url || null;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn('[record_stop]', msg);
      submittingRef.current = false;
      if (myGen === recordGenRef.current && mountedRef.current) {
        setPhase('idle');
        setErrorNote(
          language === 'te-IN'
            ? 'రికార్డింగ్ ఆపలేకపోయాము. దయచేసి మళ్లీ ప్రయత్నించండి.'
            : 'Could not stop recording. Please try again or tap a quick question.'
        );
      }
      return;
    }

    // Separate audio mode reset so a failure never discards a valid recorded file.
    try {
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
    } catch (modeErr) {
      console.warn('[record_stop] audio mode reset failed', modeErr instanceof Error ? modeErr.message : String(modeErr));
    }

    if (myGen !== recordGenRef.current || !mountedRef.current) {
      submittingRef.current = false;
      return;
    }

    if (!uri) {
      console.warn('[record_stop] empty uri');
      submittingRef.current = false;
      if (mountedRef.current) {
        setPhase('idle');
        setErrorNote(
          language === 'te-IN'
            ? 'ఆడియో సేవ్ కాలేదు. దయచేసి మళ్లీ ప్రయత్నించండి.'
            : 'No audio file was saved. Please try again or tap a quick question.'
        );
      }
      return;
    }

    try {
      const normalizedUri = /^(file|content):\/\//i.test(uri) ? uri : `file://${uri}`;
      const info = new File(normalizedUri).info();
      if (typeof info.size === 'number' && info.size > VOICE_MAX_AUDIO_BYTES) {
        console.warn('[record_stop] exceeded size limit', info.size);
        submittingRef.current = false;
        setPhase('idle');
        setErrorNote(
          language === 'te-IN'
            ? 'రికార్డింగ్ చాలా పెద్దదిగా ఉంది. దయచేసి చిన్న ప్రశ్న అడగండి.'
            : 'Recording was too long. Please keep your question short and try again.'
        );
        return;
      }
    } catch {
      // Proceed to upload if file.info() is unavailable on this platform.
    }

    sttAbortRef.current?.abort();
    const sttAbort = new AbortController();
    sttAbortRef.current = sttAbort;
    const submitLang = language;

    const stt = await transcribeVoiceApi(apiBaseUrl, {
      audioUri: uri,
      mimeType: 'audio/mp4',
      fileName: 'voice.m4a',
      language: submitLang,
      signal: sttAbort.signal,
    });
    if (sttAbortRef.current === sttAbort) sttAbortRef.current = null;
    submittingRef.current = false;
    if (sttAbort.signal.aborted || myGen !== recordGenRef.current || !mountedRef.current) return;
    if (!stt.transcript) {
      if (stt.errorDetail) console.warn('[stt_http]', stt.errorDetail);
      setPhase('idle');
      setErrorNote(
        stt.errorDetail ||
          (submitLang === 'te-IN'
            ? 'మీ మాటలను అర్థం చేసుకోలేకపోయాము. దయచేసి దిగువ ప్రశ్నను నొక్కండి.'
            : 'Could not transcribe speech. Please try again or tap a quick question below.')
      );
      return;
    }
    setProviderBadge(formatVoiceProvider(stt.provider));
    await runVoiceQuery(stt.transcript, submitLang);
  }, [apiBaseUrl, language, recorder, runVoiceQuery, stopRecordingTimer]);

  const toggleMic = useCallback(async () => {
    if (phase === 'listening') {
      await stopAndSubmitRecording();
      return;
    }
    if (phase === 'speaking') {
      cancelSpeech();
      setPhase('idle');
      return;
    }
    if (phase === 'checking') {
      return;
    }

    cancelSpeech();
    setErrorNote(null);
    const myGen = ++recordGenRef.current;

    let perm;
    try {
      perm = await requestRecordingPermissionsAsync();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn('[mic_permission]', msg);
      if (mountedRef.current) {
        setErrorNote(
          language === 'te-IN'
            ? 'మైక్రోఫోన్ అనుమతిని తనిఖీ చేయలేకపోయాము. దయచేసి మళ్లీ ప్రయత్నించండి.'
            : 'Could not check microphone permission. Please try again or tap a quick question.'
        );
      }
      return;
    }

    if (myGen !== recordGenRef.current || !mountedRef.current) return;
    if (!perm.granted) {
      setPermissionBlocked(true);
      console.warn('[mic_permission] denied', perm.status);
      setErrorNote(
        language === 'te-IN'
          ? 'మైక్రోఫోన్ అనుమతి లేదు. సెట్టింగ్‌లలో అనుమతించండి లేదా దిగువ ప్రశ్నను నొక్కండి.'
          : 'Microphone permission denied. Enable it in Settings or tap a quick question.'
      );
      return;
    }

    setPermissionBlocked(false);
    try {
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      if (myGen !== recordGenRef.current || !mountedRef.current) return;
      await recorder.prepareToRecordAsync();
      if (myGen !== recordGenRef.current || !mountedRef.current) return;
      recorder.record();
      recordingActiveRef.current = true;
      setPhase('listening');
      maxRecordTimerRef.current = setTimeout(() => {
        void stopAndSubmitRecording();
      }, VOICE_MAX_RECORD_MS);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.warn('[record_start]', msg);
      if (mountedRef.current) {
        recordingActiveRef.current = false;
        setPhase('idle');
        setErrorNote(
          language === 'te-IN'
            ? 'మైక్రోఫోన్ ప్రారంభించలేకపోయాము. దయచేసి మళ్లీ ప్రయత్నించండి.'
            : 'Could not start microphone. Please try again or tap a quick question.'
        );
      }
    }
  }, [cancelSpeech, language, phase, recorder, stopAndSubmitRecording]);

  const setLanguage = useCallback(
    (next: VoiceLanguage) => {
      if (next === language) return;
      cancelSpeech();
      queryAbortRef.current?.abort();
      cancelActiveRecording();
      setPhase('idle');
      setErrorNote(null);
      setAnswer(null);
      setTranscript('');
      setProviderBadge(null);
      setLanguageState(next);
    },
    [cancelActiveRecording, cancelSpeech, language]
  );

  const stopAll = useCallback(() => {
    queryAbortRef.current?.abort();
    cancelActiveRecording();
    cancelSpeech();
    setPhase('idle');
  }, [cancelActiveRecording, cancelSpeech]);

  const openAppSettings = useCallback(() => {
    void Linking.openSettings().catch(() => {
      setErrorNote(
        'Could not open Settings automatically. Open Settings > Apps > this app > Permissions > Microphone. [mic_permission]'
      );
    });
  }, []);

  return {
    language,
    setLanguage,
    phase,
    transcript,
    answer,
    providerBadge,
    errorNote,
    health,
    permissionBlocked,
    openAppSettings,
    chips: VOICE_CHIPS[language],
    askChip,
    toggleMic,
    stopAll,
  };
}
