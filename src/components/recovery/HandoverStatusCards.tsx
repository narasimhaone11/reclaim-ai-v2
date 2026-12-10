import { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  KeyRound,
  MapPin,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import type { ItemCategory } from '../../shared/constants/domain.ts';
import type { HandoverRecord } from '../../shared/types/domain.ts';
import {
  formatFriendlyDate,
  formatHandoverStatusForUser,
} from '../../shared/utils/reportLabels.ts';
import { PrivatePhotoThumb } from '../ui/PrivatePhotoThumb.tsx';

interface HandoverStatusCardsProps {
  itemTitle: string;
  category: ItemCategory;
  mediaId?: string;
  fallbackLocation?: string;
  recovery: HandoverRecord;
  isOwner: boolean;
  isFinderOrAdmin: boolean;
  isBusy: boolean;
  onVerifyCode: (recovery: HandoverRecord, code: string) => Promise<void>;
  onConfirmHandover: (recovery: HandoverRecord) => Promise<void>;
  onRegenerateCode: (recovery: HandoverRecord) => Promise<void>;
  onRevokeHandover: (recovery: HandoverRecord, reason: string) => Promise<void>;
}

export function HandoverStatusCards({
  itemTitle,
  category,
  mediaId,
  fallbackLocation,
  recovery,
  isOwner,
  isFinderOrAdmin,
  isBusy,
  onVerifyCode,
  onConfirmHandover,
  onRegenerateCode,
  onRevokeHandover,
}: HandoverStatusCardsProps) {
  const [enteredCode, setEnteredCode] = useState('');
  const [revokeConfirmOpen, setRevokeConfirmOpen] = useState(false);
  const [revokeReason, setRevokeReason] = useState('');

  if (recovery.status === 'completed') {
    const recoveryDate =
      recovery.confirmedByOwnerAt ??
      recovery.confirmedByFinderAt ??
      recovery.updatedAt;

    return (
      <div className="rounded-xl border border-[#CBE6E1] bg-white p-4 sm:p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#E9F5F3] text-[#087F73]">
            <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-bold text-[#102421]">
              Item recovered!
            </h3>
            <p className="text-xs text-[#4A615D]">
              Your item is back where it belongs.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 rounded-xl border border-[#EDF2F0] bg-[#F7F9F8] p-3 text-xs sm:grid-cols-2">
          <div>
            <p className="text-[#4A615D]">Item</p>
            <p className="font-semibold text-[#102421]">{itemTitle}</p>
          </div>
          <div>
            <p className="text-[#4A615D]">Recovery date</p>
            <p className="font-semibold text-[#102421]">
              {formatFriendlyDate(recoveryDate)}
            </p>
          </div>
          <div>
            <p className="text-[#4A615D]">Verification</p>
            <p className="font-semibold text-[#087F73]">Completed</p>
          </div>
          <div>
            <p className="text-[#4A615D]">Handover</p>
            <p className="font-semibold text-[#087F73]">Completed</p>
          </div>
        </div>
      </div>
    );
  }

  if (recovery.status === 'cancelled') {
    return (
      <div className="rounded-xl border border-[#DCE4E1] bg-white p-4 text-xs text-[#4A615D] space-y-1">
        <p className="font-semibold text-[#102421]">Handover cancelled</p>
        <p>{recovery.notes ?? 'This collection authorization was cancelled.'}</p>
      </div>
    );
  }

  const locationLabel =
    recovery.meetingLocation ?? fallbackLocation ?? 'Campus Security Desk';
  const codeIsVerified = Boolean(recovery.codeVerifiedAt);
  const codeLockedUntilMs = recovery.codeLockedUntil
    ? Date.parse(recovery.codeLockedUntil)
    : 0;
  const codeLockoutActive = codeLockedUntilMs > Date.now();
  const isExpired =
    recovery.status === 'expired' ||
    (Boolean(recovery.authorizationExpiresAt) &&
      Date.parse(recovery.authorizationExpiresAt!) < Date.now() &&
      !codeIsVerified);

  return (
    <div className="rounded-xl border border-[#CBE6E1] bg-white p-4 sm:p-5 space-y-4">
      <div className="flex items-start gap-3">
        <PrivatePhotoThumb
          mediaId={mediaId}
          category={category}
          alt={itemTitle}
          className="h-14 w-14"
        />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-base font-semibold text-[#102421]">
              Ready for collection
            </h3>
            <span className="text-xs font-medium text-[#087F73]">
              {formatHandoverStatusForUser(recovery.status)}
            </span>
          </div>
          <p className="text-xs font-medium text-[#102421]">{itemTitle}</p>
          <p className="inline-flex items-center gap-1 text-xs text-[#4A615D]">
            <MapPin className="h-3.5 w-3.5 text-[#087F73]" aria-hidden="true" />
            <span>Safe collection spot: {locationLabel}</span>
          </p>
        </div>
      </div>

      <p className="rounded-xl border border-[#EDF2F0] bg-[#F7F9F8] p-3 text-xs text-[#4A615D]">
        Meet at the designated campus location during open desk hours. Never share personal contact addresses or hand over the item until the 6-digit recovery code is verified.
      </p>

      {/* Owner-only 6-digit code display */}
      {isOwner ? (
        <div className="rounded-xl border border-[#CBE6E1] bg-[#E9F5F3] p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#102421]">
              <KeyRound className="h-4 w-4 text-[#087F73]" aria-hidden="true" />
              <span>Your private 6-digit recovery code</span>
            </span>
            {recovery.authorizationExpiresAt && !codeIsVerified ? (
              <span className="inline-flex items-center gap-1 text-xs text-[#4A615D]">
                <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  Expires {formatFriendlyDate(recovery.authorizationExpiresAt)}
                </span>
              </span>
            ) : null}
          </div>

          {recovery.recoveryCode ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p
                aria-label="Recovery code"
                className="font-mono text-2xl font-bold tracking-[0.25em] text-[#087F73]"
              >
                {recovery.recoveryCode}
              </p>
              {!codeIsVerified ? (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void onRegenerateCode(recovery)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl border border-[#087F73]/30 bg-white px-3 py-1.5 text-xs font-medium text-[#087F73] hover:bg-[#F7F9F8] disabled:opacity-60"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Regenerate code</span>
                </button>
              ) : null}
            </div>
          ) : codeIsVerified ? (
            <p className="text-xs font-medium text-[#087F73]">
              Your recovery code was verified in person. Confirm below once you have received your item.
            </p>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-[#4A615D]">
                {isExpired
                  ? 'Your previous recovery code expired.'
                  : 'Generate a fresh 6-digit recovery code before meeting at pickup.'}
              </p>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void onRegenerateCode(recovery)}
                className="inline-flex min-h-[38px] items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#087F73] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#06665C] disabled:opacity-60"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Generate new code</span>
              </button>
            </div>
          )}

          {codeIsVerified && !recovery.confirmedByOwnerAt ? (
            <div className="border-t border-[#CBE6E1] pt-3 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-[#102421]">
                Have you physically received your item?
              </p>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void onConfirmHandover(recovery)}
                className="min-h-[42px] whitespace-nowrap rounded-xl bg-[#087F73] px-4 py-2 text-xs font-semibold text-white hover:bg-[#06665C] disabled:opacity-60"
              >
                {isBusy ? 'Confirming…' : 'Confirm I received my item'}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Finder / Staff code verification entry */}
      {isFinderOrAdmin ? (
        <div className="rounded-xl border border-[#DCE4E1] bg-[#F7F9F8] p-4 space-y-3">
          {codeIsVerified ? (
            <div className="flex items-start gap-2 text-xs text-[#087F73]">
              <ShieldCheck
                className="mt-0.5 h-4 w-4 shrink-0"
                aria-hidden="true"
              />
              <div className="space-y-0.5">
                <p className="font-semibold text-[#102421]">
                  6-digit recovery code verified
                </p>
                <p className="text-[#4A615D]">
                  Waiting for the owner to confirm they have received the item to complete this recovery.
                </p>
              </div>
            </div>
          ) : (
            <>
              <div className="space-y-0.5">
                <p className="text-xs font-semibold text-[#102421]">
                  Verify owner&apos;s 6-digit recovery code at handover
                </p>
                <p className="text-xs text-[#4A615D]">
                  Ask the owner to show their 6-digit recovery code before handing over the item.
                </p>
              </div>

              {codeLockoutActive ? (
                <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-900">
                  <AlertCircle
                    className="mt-0.5 h-4 w-4 shrink-0 text-red-600"
                    aria-hidden="true"
                  />
                  <span>
                    Code entry temporarily locked until{' '}
                    {formatFriendlyDate(recovery.codeLockedUntil!)} after too many failed attempts.
                  </span>
                </div>
              ) : null}

              <div className="flex flex-wrap items-end gap-2.5">
                <div className="flex-1 min-w-[160px] space-y-1">
                  <label
                    htmlFor={`verify-code-${recovery.id}`}
                    className="block text-xs font-medium text-[#102421]"
                  >
                    6-digit recovery code
                  </label>
                  <input
                    id={`verify-code-${recovery.id}`}
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    disabled={isBusy || codeLockoutActive || isExpired}
                    value={enteredCode}
                    onChange={(e) =>
                      setEnteredCode(e.target.value.replace(/\D/g, '').slice(0, 6))
                    }
                    placeholder="6 digits"
                    className="min-h-[42px] w-full rounded-xl border border-[#CBD7D3] bg-white px-3 py-2 font-mono text-sm tracking-widest text-[#102421] focus:border-[#087F73] focus:outline-none"
                  />
                </div>
                <button
                  type="button"
                  disabled={
                    isBusy ||
                    codeLockoutActive ||
                    isExpired ||
                    enteredCode.trim().length !== 6
                  }
                  onClick={() => void onVerifyCode(recovery, enteredCode.trim())}
                  className="min-h-[42px] whitespace-nowrap rounded-xl bg-[#087F73] px-4 py-2 text-xs font-semibold text-white hover:bg-[#06665C] disabled:opacity-50"
                >
                  {isBusy ? 'Verifying…' : 'Verify recovery code'}
                </button>
              </div>
            </>
          )}

          {!revokeConfirmOpen ? (
            <div className="border-t border-[#DCE4E1] pt-2.5 flex justify-end">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => setRevokeConfirmOpen(true)}
                className="text-xs font-medium text-red-700 hover:underline"
              >
                Cancel handover authorization
              </button>
            </div>
          ) : (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 space-y-2">
              <label
                htmlFor={`revoke-reason-${recovery.id}`}
                className="block text-xs font-medium text-red-900"
              >
                Reason for cancelling handover (optional)
              </label>
              <input
                id={`revoke-reason-${recovery.id}`}
                type="text"
                value={revokeReason}
                onChange={(e) => setRevokeReason(e.target.value)}
                maxLength={300}
                placeholder="e.g., Claimant did not appear or details changed"
                className="min-h-[38px] w-full rounded-xl border border-red-200 bg-white px-3 py-1.5 text-xs text-[#102421] focus:border-red-500 focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRevokeConfirmOpen(false)}
                  className="min-h-[34px] rounded-xl px-3 text-xs font-medium text-[#4A615D]"
                >
                  Keep active
                </button>
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={async () => {
                    await onRevokeHandover(recovery, revokeReason.trim());
                    setRevokeConfirmOpen(false);
                    setRevokeReason('');
                  }}
                  className="min-h-[34px] rounded-xl bg-red-700 px-3.5 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-60"
                >
                  Cancel handover
                </button>
              </div>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
