import {
    createBridgeCallerProofSession,
    type BridgeCallerProof,
    type BridgeCallerProofSession,
} from "../libs/ecosystem-bridge-kit";

let contactsCallerProofSession: BridgeCallerProofSession | null = null;
let contactsCallerProofPlugin: unknown;

export function initContactsBridgeCallerProof(plugin: unknown): BridgeCallerProof | undefined {
    if (!contactsCallerProofSession || contactsCallerProofPlugin !== plugin) {
        contactsCallerProofSession?.dispose();
        contactsCallerProofPlugin = plugin;
        contactsCallerProofSession = createBridgeCallerProofSession(plugin, { source: "contacts" });
    }
    return contactsCallerProofSession.ensureBound();
}

export function clearContactsBridgeCallerProof(plugin: unknown): void {
    if (!contactsCallerProofSession) return;
    if (plugin === undefined || plugin === contactsCallerProofPlugin) {
        contactsCallerProofSession.dispose();
        contactsCallerProofSession = null;
        contactsCallerProofPlugin = undefined;
    }
}

export function getContactsBridgeCallerProof(): BridgeCallerProof | undefined {
    return contactsCallerProofSession?.getProof();
}
