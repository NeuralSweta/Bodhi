import { useEffect, useRef, useState } from 'react';
import { Mic, MicOff, Volume2, Pause, Play, Square, LoaderCircle, AlertTriangle, Check, X } from 'lucide-react';
import {
    getSpeechRecognitionSupport,
    getSpeechSynthesisSupport,
    getAvailableVoices,
    pickVoiceForLanguage,
    prepareSpeechFriendlyText,
    createSpeechRecognizer,
    recordAudioClip,
} from '../utils/voiceService';
import { mentorApi } from '../api/mentorApi';

/**
 * Per-message Text-to-Speech player with Play/Pause/Resume/Stop, rate control,
 * voice selection, and speech-friendly summary preview.
 */
export function MessageSpeechControls({
    text,
    language = 'english',
    speechRate = 1.0,
    selectedVoiceUri = '',
    autoPlay = false,
    isMicActive = false,
    onPlaybackStart,
}) {
    const supported = getSpeechSynthesisSupport();
    const [state, setState] = useState('idle'); // idle | playing | paused
    const [showSummary, setShowSummary] = useState(false);
    const utteranceRef = useRef(null);
    const autoPlayedRef = useRef(false);

    const spokenText = prepareSpeechFriendlyText(text);

    const stopSpeech = () => {
        if (!supported) return;
        window.speechSynthesis.cancel();
        utteranceRef.current = null;
        setState('idle');
    };

    const startSpeech = () => {
        if (!supported || !spokenText) return;
        onPlaybackStart?.();
        window.speechSynthesis.cancel();

        const utterance = new SpeechSynthesisUtterance(spokenText);
        const voices = getAvailableVoices();
        const chosen = voices.find((v) => v.voiceURI === selectedVoiceUri) || pickVoiceForLanguage(voices, language);
        if (chosen) utterance.voice = chosen;
        utterance.lang = language === 'hinglish' ? 'en-IN' : 'en-US';
        utterance.rate = speechRate;

        utterance.onstart = () => setState('playing');
        utterance.onpause = () => setState('paused');
        utterance.onresume = () => setState('playing');
        utterance.onend = () => setState('idle');
        utterance.onerror = () => setState('idle');

        utteranceRef.current = utterance;
        window.speechSynthesis.speak(utterance);
    };

    const togglePauseResume = () => {
        if (!supported) return;
        if (state === 'playing') {
            window.speechSynthesis.pause();
            setState('paused');
        } else if (state === 'paused') {
            window.speechSynthesis.resume();
            setState('playing');
        }
    };

    useEffect(() => {
        if (isMicActive && state !== 'idle') {
            window.speechSynthesis.cancel();
            utteranceRef.current = null;
        }
    }, [isMicActive, state]);

    useEffect(() => {
        if (autoPlay && !autoPlayedRef.current && supported && spokenText && !isMicActive) {
            autoPlayedRef.current = true;
            startSpeech();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [autoPlay]);

    useEffect(() => {
        return () => {
            if (utteranceRef.current && supported) {
                window.speechSynthesis.cancel();
            }
        };
    }, [supported]);

    if (!supported) {
        return null;
    }

    return (
        <div className="mt-2 pt-2 border-t border-neutral-100 dark:border-neutral-800/80 flex flex-wrap items-center gap-2 text-[11px] text-neutral-500 dark:text-neutral-400">
            {state === 'idle' ? (
                <button
                    type="button"
                    onClick={startSpeech}
                    disabled={isMicActive || !spokenText}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-600 dark:text-neutral-300 disabled:opacity-50"
                    title="Listen to spoken explanation"
                >
                    <Volume2 size={12} />
                    Listen
                </button>
            ) : (
                <>
                    <button
                        type="button"
                        onClick={togglePauseResume}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-accent-50 dark:bg-accent-950/30 text-accent-700 dark:text-accent-300"
                    >
                        {state === 'playing' ? <><Pause size={12} /> Pause</> : <><Play size={12} /> Resume</>}
                    </button>
                    <button
                        type="button"
                        onClick={stopSpeech}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-neutral-100 dark:hover:bg-neutral-800 text-red-600 dark:text-red-400"
                    >
                        <Square size={11} />
                        Stop
                    </button>
                </>
            )}

            <button
                type="button"
                onClick={() => setShowSummary((v) => !v)}
                className="text-[11px] underline hover:text-neutral-700 dark:hover:text-neutral-200"
            >
                {showSummary ? 'Hide spoken text' : 'Spoken script'}
            </button>

            {showSummary && spokenText && (
                <div className="w-full mt-1 p-2 rounded bg-neutral-50 dark:bg-neutral-800/60 text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
                    {spokenText}
                </div>
            )}
        </div>
    );
}

/**
 * Voice input controller supporting browser SpeechRecognition + optional Whisper fallback,
 * editable transcript preview before submit, and explicit permission/unsupported messages.
 */
export function VoiceInputController({
    repositoryId,
    language = 'auto',
    disabled = false,
    backendWhisperAvailable = false,
    onRecordingActiveChange,
    onTranscriptReady,
}) {
    const support = getSpeechRecognitionSupport();
    const [status, setStatus] = useState('idle'); // idle | recording | transcribing | preview
    const [draftTranscript, setDraftTranscript] = useState('');
    const [interimText, setInterimText] = useState('');
    const [voiceError, setVoiceError] = useState('');

    const recognizerRef = useRef(null);
    const recorderRef = useRef(null);

    const effectiveLang = language === 'hinglish' ? 'hinglish' : 'english';

    const updateRecordingState = (next) => {
        setStatus(next);
        onRecordingActiveChange?.(next === 'recording');
    };

    const startRecording = async () => {
        if (disabled) return;
        setVoiceError('');
        setInterimText('');

        // Pause any ongoing TTS playback before listening
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
            window.speechSynthesis.cancel();
        }

        if (support.browserStt) {
            const recognizer = createSpeechRecognizer({
                language: effectiveLang,
                onInterim: (text) => setInterimText(text),
                onFinal: (text) => setDraftTranscript((prev) => `${prev ? `${prev} ` : ''}${text}`.trim()),
                onError: (err) => {
                    setVoiceError(err.message);
                    updateRecordingState('idle');
                },
                onStateChange: (nextState) => {
                    if (nextState === 'idle') {
                        setDraftTranscript((curr) => {
                            if (curr.trim()) {
                                setStatus('preview');
                            } else {
                                setStatus('idle');
                            }
                            return curr;
                        });
                        onRecordingActiveChange?.(false);
                    } else {
                        updateRecordingState(nextState);
                    }
                },
            });

            recognizerRef.current = recognizer;
            try {
                recognizer.start();
            } catch (err) {
                setVoiceError(err?.message || 'Unable to start speech recognition.');
                updateRecordingState('idle');
            }
            return;
        }

        if (support.mediaRecorder && backendWhisperAvailable) {
            try {
                recorderRef.current = await recordAudioClip({
                    onStateChange: (next) => updateRecordingState(next),
                });
            } catch (err) {
                setVoiceError(
                    err?.name === 'NotAllowedError'
                        ? 'Microphone permission was denied. Allow mic access in your browser settings.'
                        : (err?.message || 'Unable to access microphone.')
                );
                updateRecordingState('idle');
            }
            return;
        }

        setVoiceError(
            'Voice input is unavailable in this browser (Web Speech API unsupported and server transcription not configured). You can still type your question below.'
        );
    };

    const stopRecording = async () => {
        if (recognizerRef.current) {
            recognizerRef.current.stop();
            recognizerRef.current = null;
            setInterimText('');
            setStatus((prev) => (draftTranscript.trim() ? 'preview' : prev === 'recording' ? 'idle' : prev));
            onRecordingActiveChange?.(false);
            return;
        }

        if (recorderRef.current) {
            const rec = recorderRef.current;
            recorderRef.current = null;
            try {
                const { audioBase64, mimeType } = await rec.stopAndGetBase64();
                const res = await mentorApi.transcribeAudio(repositoryId, {
                    audioBase64,
                    mimeType,
                    language,
                });
                const text = res.data?.data?.text || '';
                if (text) {
                    setDraftTranscript(text);
                    setStatus('preview');
                } else {
                    setVoiceError('No speech could be transcribed.');
                    setStatus('idle');
                }
            } catch (err) {
                setVoiceError(err.response?.data?.error?.message || err.message || 'Audio transcription failed.');
                setStatus('idle');
            } finally {
                onRecordingActiveChange?.(false);
            }
        }
    };

    const confirmTranscript = (autoSend = false) => {
        const cleaned = draftTranscript.trim();
        if (!cleaned) return;
        onTranscriptReady?.(cleaned, { autoSend });
        setDraftTranscript('');
        setInterimText('');
        setStatus('idle');
    };

    const discardTranscript = () => {
        setDraftTranscript('');
        setInterimText('');
        setStatus('idle');
    };

    useEffect(() => {
        return () => {
            recognizerRef.current?.abort();
            recorderRef.current?.cancel();
        };
    }, []);

    return (
        <div className="space-y-2">
            {/* Mic trigger button rendered inline by parent or compact toolbar */}
            <div className="flex items-center gap-2">
                {status === 'recording' ? (
                    <button
                        type="button"
                        onClick={stopRecording}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-red-600 hover:bg-red-500 text-white transition-colors"
                    >
                        <MicOff size={14} />
                        Stop recording
                    </button>
                ) : status === 'transcribing' ? (
                    <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300">
                        <LoaderCircle size={13} className="animate-spin" />
                        Transcribing audio...
                    </span>
                ) : (
                    <button
                        type="button"
                        onClick={startRecording}
                        disabled={disabled}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 hover:border-accent-400 hover:text-accent-600 dark:hover:text-accent-400 transition-colors disabled:opacity-50"
                        title="Speak your question (English or Hinglish)"
                    >
                        <Mic size={14} />
                        Voice input
                    </button>
                )}

                {status === 'recording' && (
                    <span className="flex items-center gap-1.5 text-xs text-red-600 dark:text-red-400">
                        <span className="w-2 h-2 rounded-full bg-red-500 animate-ping" />
                        Listening ({effectiveLang === 'hinglish' ? 'Hinglish / en-IN' : 'English'})...
                    </span>
                )}
            </div>

            {/* Live transcript preview & editing before submission */}
            {(status === 'recording' || status === 'preview') && (draftTranscript || interimText) && (
                <div className="p-2.5 rounded-lg border border-accent-200 dark:border-accent-800 bg-accent-50/50 dark:bg-accent-950/20 space-y-2">
                    <div className="flex items-center justify-between text-[11px] text-neutral-500 dark:text-neutral-400">
                        <span>Transcript preview (review & edit before sending):</span>
                    </div>
                    <textarea
                        value={`${draftTranscript}${interimText ? `${draftTranscript ? ' ' : ''}${interimText}` : ''}`}
                        onChange={(e) => {
                            setInterimText('');
                            setDraftTranscript(e.target.value);
                        }}
                        rows={2}
                        className="w-full input-base text-xs py-1.5"
                    />
                    {status === 'preview' && (
                        <div className="flex items-center gap-2 justify-end">
                            <button
                                type="button"
                                onClick={discardTranscript}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs text-neutral-600 dark:text-neutral-400 hover:bg-neutral-200/60 dark:hover:bg-neutral-800"
                            >
                                <X size={12} /> Discard
                            </button>
                            <button
                                type="button"
                                onClick={() => confirmTranscript(false)}
                                className="btn-secondary text-xs py-1 px-2.5"
                            >
                                Put in input box
                            </button>
                            <button
                                type="button"
                                onClick={() => confirmTranscript(true)}
                                className="btn-primary text-xs py-1 px-2.5"
                            >
                                <Check size={12} /> Send question
                            </button>
                        </div>
                    )}
                </div>
            )}

            {voiceError && (
                <div className="flex items-start gap-2 p-2 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300">
                    <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                    <span className="flex-1">{voiceError}</span>
                    <button type="button" onClick={() => setVoiceError('')} className="hover:opacity-70">
                        <X size={12} />
                    </button>
                </div>
            )}
        </div>
    );
}
