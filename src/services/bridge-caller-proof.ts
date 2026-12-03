import {
    bindTrustedBridgeCaller,
    unbindTrustedBridgeCaller,
    type BridgeCallerProof,
} from "../libs/ecosystem-bridge-kit";

let contactsCallerProof: BridgeCallerProof | undefined;

export function initContactsBridgeCallerProof(plugin: unknown): BridgeCallerProof | undefined {
    try {
        contactsCallerProof = bindTrustedBridgeCaller(plugin);
    } catch {
        contactsCallerProof = undefined;
    }
    return contactsCallerProof;
}

export function clearContactsBridgeCallerProof(plugin: unknown): void {
    unbindTrustedBridgeCaller(plugin);
    contactsCallerProof = undefined;
}

export function getContactsBridgeCallerProof(): BridgeCallerProof | undefined {
    return contactsCallerProof;
}
