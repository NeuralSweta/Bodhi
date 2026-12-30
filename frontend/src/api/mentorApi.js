import api from './axios.js';

const BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:5000';

export const mentorApi = {
    getCapabilities(repositoryId) {
        return api.get(`/api/v1/repositories/${repositoryId}/mentor/capabilities`);
    },

    sendMessage(repositoryId, question, conversationId, options = {}) {
        return api.post(
            `/api/v1/repositories/${repositoryId}/mentor/chat`,
            {
                question,
                ...(conversationId ? { conversationId } : {}),
                ...(options.mode ? { mode: options.mode } : {}),
                ...(options.language ? { language: options.language } : {}),
                ...(options.focus ? { focus: options.focus } : {}),
            }
        );
    },

    /**
     * Streams AI Mentor responses over SSE using fetch + AbortController.
     */
    async streamMessage(repositoryId, payload, { signal, onMeta, onToken, onStatus, onReset, onDone, onError } = {}) {
        const response = await fetch(
            `${BASE_URL}/api/v1/repositories/${repositoryId}/mentor/chat/stream`,
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Accept: 'text/event-stream',
                },
                body: JSON.stringify(payload),
                signal,
            }
        );

        if (!response.ok) {
            const errJson = await response.json().catch(() => ({}));
            const errMsg =
                errJson?.error?.message ||
                errJson?.message ||
                `Streaming request failed (HTTP ${response.status})`;
            throw new Error(errMsg);
        }

        if (!response.body) {
            throw new Error('Streaming is not supported by this browser.');
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let buffer = '';
        let currentEvent = 'message';
        let dataLines = [];

        const dispatchEvent = () => {
            if (dataLines.length === 0) return;
            const rawData = dataLines.join('\n');
            dataLines = [];

            let parsed;
            try {
                parsed = JSON.parse(rawData);
            } catch {
                parsed = { raw: rawData };
            }

            if (currentEvent === 'meta' && onMeta) onMeta(parsed);
            else if (currentEvent === 'token' && onToken) onToken(parsed.delta || '');
            else if (currentEvent === 'status' && onStatus) onStatus(parsed);
            else if (currentEvent === 'reset' && onReset) onReset(parsed);
            else if (currentEvent === 'done' && onDone) onDone(parsed);
            else if (currentEvent === 'error') {
                const msg = parsed?.message || 'Streaming error occurred.';
                if (onError) onError(new Error(msg));
                else throw new Error(msg);
            }
            currentEvent = 'message';
        };

        try {
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;

                buffer += decoder.decode(value, { stream: true });
                const lines = buffer.split(/\r?\n/);
                buffer = lines.pop() || '';

                for (const line of lines) {
                    if (line === '') {
                        dispatchEvent();
                        continue;
                    }
                    if (line.startsWith('event:')) {
                        currentEvent = line.slice(6).trim();
                    } else if (line.startsWith('data:')) {
                        dataLines.push(line.slice(5).trim());
                    }
                }
            }
            dispatchEvent();
        } finally {
            reader.releaseLock();
        }
    },

    transcribeAudio(repositoryId, { audioBase64, mimeType, language }) {
        return api.post(
            `/api/v1/repositories/${repositoryId}/mentor/speech/transcribe`,
            { audioBase64, mimeType, language }
        );
    },

    getConversation(repositoryId, conversationId) {
        return api.get(
            `/api/v1/repositories/${repositoryId}/mentor/conversations/${conversationId}`
        );
    },

    listConversations(repositoryId) {
        return api.get(
            `/api/v1/repositories/${repositoryId}/mentor/conversations`
        );
    },

    deleteConversation(repositoryId, conversationId) {
        return api.delete(
            `/api/v1/repositories/${repositoryId}/mentor/conversations/${conversationId}`
        );
    },

    renameConversation(repositoryId, conversationId, title) {
        return api.patch(
            `/api/v1/repositories/${repositoryId}/mentor/conversations/${conversationId}/rename`,
            { title }
        );
    },
};
