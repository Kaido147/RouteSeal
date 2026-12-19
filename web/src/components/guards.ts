import { StrKey } from '@stellar/stellar-sdk';
import type { Merchant, PaymentRequestPayload, RouteProposal } from '../lib/types';
export function signerMatches(account?: string, required?: string) {
  return !!required && account === required;
}
export function reviewedProposal(
  id: string,
  merchant: Merchant | null,
  proposal: RouteProposal | null,
  nonce: string,
) {
  return (
    merchant?.status === 'Active' &&
    merchant.merchantId === id.trim().toLowerCase() &&
    proposal?.merchantId === merchant.merchantId &&
    proposal.proposalNonce === nonce
  );
}
export function routeMatches(request: PaymentRequestPayload, merchant: Merchant | null) {
  return (
    merchant?.status === 'Active' &&
    merchant.merchantId === request.merchantId &&
    merchant.activeRecipient === request.claimedRecipient &&
    merchant.routeVersion === request.claimedRouteVersion
  );
}
export function distinctRecipient(address: string, approved: string) {
  return StrKey.isValidEd25519PublicKey(address.trim()) && address.trim() !== approved;
}
