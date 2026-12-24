import { useCallback, useEffect, useRef, useState } from 'react';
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

  const player = useAudioPlayer(null);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);

  const cacheRef = useRef<Map<string, VoiceQueryResponse>>(new Map());
  const playGenRef = useRef(0);
  const recordGenRef = useRef(0);
  const queryAbortRef = useRef<AbortController | null>(null);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const maxRecordTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const recordingActiveRef = useRef(false);

  const cancelSpeech = useCallback(() => {
    playGenRef.current += 1;
    ttsAbortRef.current?.abort();
    ttsAbortRef.current = null;
    try {
      player.pause();
    } catch {
      // Player may already be stopped/released.
    }
    void Speech.stop().catch(() => {});
  }, [player]);

  const stopRecordingTimer = useCallback(() => {
    if (maxRecordTimerRef.current) {
      clearTimeout(maxRecordTimerRef.current);
      maxRecordTimerRef.current = null;
    }
  }, []);

  // Prewarm + 25s health keep-alive
  useEffect(() => {
    mountedRef.current = true;
    void prewarmVoice(apiBaseUrl);
    void fetchVoiceHealth(apiBaseUrl).then((h) => {
      if (mountedRef.current) setHealth(h);
    });
    const ping = setInterval(() => {
      void fetchVoiceHealth(apiBaseUrl).then((h) => {
        if (mountedRef.current) setHealth(h);
      });
    }, 25_000);
    return () => {
      mountedRef.current = false;
      clearInterval(ping);
      stopRecordingTimer();
      queryAbortRef.current?.abort();
      cancelSpeech();
      if (recordingActiveRef.current) {
        recordingActiveRef.current = false;
        void recorder.stop().catch(() => {});
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apiBaseUrl]);

  // Prefetch the 3 locked chip answers whenever state or language changes
  useEffect(() => {
    const controller = new AbortController();
    const chips = VOICE_CHIPS[language];
    for (const chip of chips) {
      const key = buildVoiceCacheKey({
        transcript: chip.transcript,
        language,
        regimenBrands,
        lastScan,
        labs,
      });
      if (cacheRef.current.has(key)) continue;
      void queryVoiceApi(apiBaseUrl, {
        transcript: chip.transcript,
        language,
        regimenBrands,
        lastScan,
        labs,
        signal: controller.signal,
      }).then((res) => {
        if (res && !controller.signal.aborted) {
          setVoiceCacheEntry(cacheRef.current, key, res);
        }
      });
    }
    return () => controller.abort();
  }, [apiBaseUrl, language, regimenBrands, lastScan, labs]);

  const speakWithRace = useCallback(
    async (text: string, lang: VoiceLanguage) => {
      cancelSpeech();
      const myGen = playGenRef.current;
      const trimmed = text.trim();
      if (!trimmed) return;

      if (mountedRef.current) setPhase('speaking');

      const speakLocalFallback = async () => {
        if (myGen !== playGenRef.current || !mountedRef.current) return;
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
            onError: () => {
              if (myGen === playGenRef.current && mountedRef.current) setPhase('idle');
            },
          });
        } catch {
          if (myGen === playGenRef.current && mountedRef.current) setPhase('idle');
        }
      };

      // Skip waiting on server TTS if backend explicitly has no TTS key.
      if (!health.ttsAvailable) {
        await speakLocalFallback();
        return;
      }

      const abort = new AbortController();
      ttsAbortRef.current = abort;
      const race = { winner: 'none' as 'none' | 'server' | 'local' };

      const timer = setTimeout(() => {
        if (race.winner !== 'none' || myGen !== playGenRef.current) return;
        race.winner = 'local';
        abort.abort();
        void speakLocalFallback();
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
        if (!tts) {
          race.winner = 'local';
          await speakLocalFallback();
          return;
        }
        race.winner = 'server';
        setProviderBadge(formatVoiceProvider(tts.provider));
        await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
        if (myGen !== playGenRef.current || !mountedRef.current) return;
        player.replace({ uri: tts.uri });
        player.play();
        // Reset phase cleanly after playback starts/completes (safe polling cap).
        const watch = setInterval(() => {
          if (myGen !== playGenRef.current || !mountedRef.current) {
            clearInterval(watch);
            return;
          }
          if (!player.playing && player.currentTime > 0 && player.duration > 0 && player.currentTime >= player.duration - 0.15) {
            clearInterval(watch);
            setPhase('idle');
          }
        }, 250);
        setTimeout(() => {
          clearInterval(watch);
          if (myGen === playGenRef.current && mountedRef.current) setPhase('idle');
        }, 28_000);
      } catch {
        clearTimeout(timer);
        if (race.winner === 'none' && myGen === playGenRef.current) {
          race.winner = 'local';
          await speakLocalFallback();
        }
      }
    },
    [apiBaseUrl, cancelSpeech, health.ttsAvailable, player]
  );

  const runVoiceQuery = useCallback(
    async (text: string, langOverride?: VoiceLanguage) => {
      const clean = text.trim();
      if (!clean) return;
      const activeLang = langOverride || language;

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

      const cached = cacheRef.current.get(key);
      if (cached) {
        // Card renders immediately from prefetch cache before audio starts.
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
      if (!res) {
        setPhase('idle');
        setErrorNote(
          activeLang === 'te-IN'
            ? 'ఇప్పుడు సమాధానం పొందలేకపోయాము. దయచేసి కనెక్షన్ తనిఖీ చేసి మళ్లీ ప్రయత్నించండి.'
            : 'Could not reach the voice service right now. Please check your connection and try again.'
        );
        return;
      }

      setVoiceCacheEntry(cacheRef.current, key, res);
      // Answer card renders BEFORE TTS starts.
      setAnswer(res);
      if (res.requiresScreenConfirm) onRequireConfirm?.();
      void speakWithRace(res.spokenText, res.language);
    },
    [apiBaseUrl, cancelSpeech, labs, language, lastScan, onRequireConfirm, regimenBrands, speakWithRace]
  );

  const askChip = useCallback(
    (chipTranscript: string) => {
      void runVoiceQuery(chipTranscript, language);
    },
    [language, runVoiceQuery]
  );

  const stopAndSubmitRecording = useCallback(async () => {
    stopRecordingTimer();
    recordGenRef.current += 1;
    if (!recordingActiveRef.current) {
      setPhase('idle');
      return;
    }
    recordingActiveRef.current = false;
    setPhase('checking');
    setErrorNote(null);

    try {
      await recorder.stop();
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
      const uri = recorder.uri;
      if (!uri) {
        setPhase('idle');
        setErrorNote(
          language === 'te-IN'
            ? 'రికార్డింగ్ సేవ్ కాలేదు. దయచేసి మళ్లీ ప్రయత్నించండి లేదా క్రింది ప్రశ్నలను నొక్కండి.'
            : 'Could not capture audio. Please try again or tap a quick question below.'
        );
        return;
      }
      const info = new File(uri).info();
      if (typeof info.size === 'number' && info.size > VOICE_MAX_AUDIO_BYTES) {
        setPhase('idle');
        setErrorNote(
          language === 'te-IN'
            ? 'రికార్డింగ్ చాలా పెద్దగా ఉంది. దయచేసి చిన్న ప్రశ్న అడగండి.'
            : 'Recording was too long. Please keep your question short.'
        );
        return;
      }
      const stt = await transcribeVoiceApi(apiBaseUrl, {
        audioUri: uri,
        mimeType: 'audio/mp4',
        fileName: 'voice.mp4',
        language,
      });
      if (!mountedRef.current) return;
      if (!stt.transcript) {
        setPhase('idle');
        setErrorNote(
          language === 'te-IN'
            ? 'మాట గుర్తించలేకపోయాము. దయచేసి క్రింది ప్రశ్నలను నొక్కండి.'
            : 'Could not transcribe right now. Please tap one of the quick questions below.'
        );
        return;
      }
      setProviderBadge(formatVoiceProvider(stt.provider));
      await runVoiceQuery(stt.transcript, language);
    } catch {
      if (mountedRef.current) {
        setPhase('idle');
        setErrorNote(
          language === 'te-IN'
            ? 'మైక్ ఉపయోగించలేకపోయాము. దయచేసి క్రింది ప్రశ్నలను నొక్కండి.'
            : 'Microphone could not finish. Please tap a quick question below.'
        );
      }
    }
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

    try {
      const perm = await requestRecordingPermissionsAsync();
      // Cancel cleanly if user tapped stop/unmounted during permission prompt.
      if (myGen !== recordGenRef.current || !mountedRef.current) return;
      if (!perm.granted) {
        setErrorNote(
          language === 'te-IN'
            ? 'మైక్రోఫోన్ అనుమతి లేదు. దయచేసి క్రింది ప్రశ్నలను నొక్కండి.'
            : 'Microphone access is off. You can still tap any quick question below.'
        );
        return;
      }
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
    } catch {
      if (mountedRef.current) {
        recordingActiveRef.current = false;
        setPhase('idle');
        setErrorNote(
          language === 'te-IN'
            ? 'మైక్రోఫోన్ ప్రారంభించలేకపోయాము. దయచేసి క్రింది ప్రశ్నలను నొక్కండి.'
            : 'Could not start microphone. You can still tap any quick question below.'
        );
      }
    }
  }, [cancelSpeech, language, phase, recorder, stopAndSubmitRecording]);

  const setLanguage = useCallback(
    (next: VoiceLanguage) => {
      if (next === language) return;
      cancelSpeech();
      queryAbortRef.current?.abort();
      if (recordingActiveRef.current) {
        stopRecordingTimer();
        recordGenRef.current += 1;
        recordingActiveRef.current = false;
        void recorder.stop().catch(() => {});
      }
      setPhase('idle');
      setErrorNote(null);
      setLanguageState(next);
    },
    [cancelSpeech, language, recorder, stopRecordingTimer]
  );

  const stopAll = useCallback(() => {
    stopRecordingTimer();
    recordGenRef.current += 1;
    queryAbortRef.current?.abort();
    cancelSpeech();
    if (recordingActiveRef.current) {
      recordingActiveRef.current = false;
      void recorder.stop().catch(() => {});
    }
    setPhase('idle');
  }, [cancelSpeech, recorder, stopRecordingTimer]);

  return {
    language,
    setLanguage,
    phase,
    transcript,
    answer,
    providerBadge,
    errorNote,
    health,
    chips: VOICE_CHIPS[language],
    askChip,
    toggleMic,
    stopAll,
  };
}
