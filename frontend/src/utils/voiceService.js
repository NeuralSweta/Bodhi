/**
 * Provider-independent voice service for AI Mentor:
 * - Speech Recognition (Web Speech API primary + optional MediaRecorder backend STT fallback)
 * - Text-to-Speech (Web SpeechSynthesis with speech-friendly code/path sanitization)
 */

export function getSpeechRecognitionSupport() {
    if (typeof window === 'undefined') return { browserStt: false, mediaRecorder: false };
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    const mediaRecorder = Boolean(navigator.mediaDevices?.getUserMedia && typeof window.MediaRecorder !== 'undefined');
    return {
        browserStt: Boolean(SpeechRec),
        mediaRecorder,
    };
}

export function getSpeechSynthesisSupport() {
    if (typeof window === 'undefined') return false;
    return Boolean('speechSynthesis' in window && typeof window.SpeechSynthesisUtterance !== 'undefined');
}

export function getAvailableVoices() {
    if (!getSpeechSynthesisSupport()) return [];
    return window.speechSynthesis.getVoices() || [];
}

export function pickVoiceForLanguage(voices, language = 'english') {
    if (!voices || voices.length === 0) return null;
    if (language === 'hinglish') {
        return (
            voices.find((v) => v.lang.toLowerCase().startsWith('hi-in')) ||
            voices.find((v) => v.lang.toLowerCase().startsWith('en-in')) ||
            voices.find((v) => v.lang.toLowerCase().startsWith('en')) ||
            voices[0]
        );
    }
    return (
        voices.find((v) => v.lang.toLowerCase().startsWith('en-in')) ||
        voices.find((v) => v.lang.toLowerCase().startsWith('en-us')) ||
        voices.find((v) => v.lang.toLowerCase().startsWith('en')) ||
        voices[0]
    );
}

/**
 * Converts Markdown + code blocks + file paths into natural speech-friendly prose.
 * Never reads raw syntax punctuation or massive code snippets aloud.
 */
export function prepareSpeechFriendlyText(markdown = '') {
    let text = String(markdown || '');

    // Replace fenced code blocks with a brief spoken summary
    text = text.replace(/```([a-zA-Z0-9_-]*)\n[\s\S]*?```/g, (_match, lang) => {
        const label = lang ? `${lang} ` : '';
        return ` (See the ${label}code snippet shown on screen.) `;
    });

    // Replace markdown tables with a brief summary
    text = text.replace(/(?:^\|.*\|\s*\n){2,}/gm, ' (Refer to the comparison table on screen.) ');

    // Simplify file paths with line numbers into readable file names
    text = text.replace(/`([a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)+\.[a-zA-Z0-9]+)(?::L?(\d+)(?:[-–]L?(\d+))?)?`/g, (_m, path, start) => {
        const fileName = path.split('/').pop();
        return start ? `file ${fileName} around line ${start}` : `file ${fileName}`;
    });

    // Strip remaining markdown formatting
    text = text
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
        .replace(/^#{1,6}\s+/gm, '')
        .replace(/^\s*>\s?/gm, '')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/\*([^*]+)\*/g, '$1')
        .replace(/^\s*[-*•]\s+/gm, '')
        .replace(/\n{2,}/g, '. ')
        .replace(/\n/g, ' ')
        .replace(/\s{2,}/g, ' ')
        .trim();

    return text;
}

export function createSpeechRecognizer({ language = 'english', onInterim, onFinal, onError, onStateChange }) {
    const SpeechRec = typeof window !== 'undefined'
        ? (window.SpeechRecognition || window.webkitSpeechRecognition)
        : null;

    if (!SpeechRec) {
        return null;
    }

    const recognition = new SpeechRec();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = language === 'hinglish' ? 'en-IN' : 'en-US';

    let stopped = false;

    recognition.onstart = () => {
        onStateChange?.('recording');
    };

    recognition.onresult = (event) => {
        let interim = '';
        let finalText = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
            const transcript = event.results[i][0]?.transcript || '';
            if (event.results[i].isFinal) {
                finalText += `${transcript} `;
            } else {
                interim += transcript;
            }
        }
        if (finalText.trim()) onFinal?.(finalText.trim());
        onInterim?.(interim.trim());
    };

    recognition.onerror = (event) => {
        if (event.error === 'aborted' && stopped) return;
        const friendlyMap = {
            'not-allowed': 'Microphone permission was denied. Please allow microphone access in your browser settings.',
            'service-not-allowed': 'Speech recognition service is blocked in this browser.',
            'no-speech': 'No speech was detected. Try speaking clearly closer to your microphone.',
            'audio-capture': 'No working microphone was detected on this device.',
            network: 'Speech recognition encountered a network error.',
        };
        onError?.({
            code: event.error || 'stt_error',
            message: friendlyMap[event.error] || `Voice input error: ${event.error}`,
        });
        onStateChange?.('idle');
    };

    recognition.onend = () => {
        onStateChange?.('idle');
    };

    return {
        start() {
            stopped = false;
            recognition.start();
        },
        stop() {
            stopped = true;
            try {
                recognition.stop();
            } catch {
                // ignore if already stopped
            }
        },
        abort() {
            stopped = true;
            try {
                recognition.abort();
            } catch {
                // ignore
            }
        },
    };
}

export async function recordAudioClip({ onStateChange }) {
    if (!navigator.mediaDevices?.getUserMedia || typeof window.MediaRecorder === 'undefined') {
        throw new Error('Audio recording is not supported in this browser.');
    }

    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mimeType = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : 'audio/mp4';
    const recorder = new MediaRecorder(stream, { mimeType });
    const chunks = [];

    recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    onStateChange?.('recording');
    recorder.start();

    return {
        stopAndGetBase64() {
            return new Promise((resolve, reject) => {
                recorder.onstop = async () => {
                    stream.getTracks().forEach((t) => t.stop());
                    onStateChange?.('transcribing');
                    try {
                        const blob = new Blob(chunks, { type: mimeType });
                        const reader = new FileReader();
                        reader.onloadend = () => {
                            resolve({ audioBase64: reader.result, mimeType });
                        };
                        reader.onerror = () => reject(new Error('Failed to read recorded audio.'));
                        reader.readAsDataURL(blob);
                    } catch (err) {
                        reject(err);
                    }
                };
                recorder.stop();
            });
        },
        cancel() {
            try {
                recorder.stop();
            } catch {
                // ignore
            }
            stream.getTracks().forEach((t) => t.stop());
            onStateChange?.('idle');
        },
    };
}
