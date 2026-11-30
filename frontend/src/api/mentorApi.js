
import api from './axios.js';

export const mentorApi = {
    sendMessage(repositoryId, question, conversationId) {
        return api.post(
            `/api/v1/repositories/${repositoryId}/mentor/chat`,
            {
                question,
                ...(conversationId ? { conversationId } : {})
            }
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
    }
};
