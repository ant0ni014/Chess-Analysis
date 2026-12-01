'use client';

import { useState, useRef, useEffect, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Delete, Lock, ShieldCheck } from 'lucide-react';

function PinGateContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = searchParams.get('next') || '/';

  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  async function submitPin(value: string) {
    if (!value.trim() || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/auth/pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: value }),
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setError(data.error || 'Falsche PIN.');
        setPin('');
        return;
      }
      router.replace(nextPath.startsWith('/') ? nextPath : '/');
      router.refresh();
    } catch {
      setError('Verbindungsfehler. Bitte erneut versuchen.');
    } finally {
      setSubmitting(false);
    }
  }

  function handleDigit(digit: string) {
    if (submitting || pin.length >= 6) return;
    setError(null);
    setPin((prev) => prev + digit);
  }

  function handleBackspace() {
    if (submitting) return;
    setError(null);
    setPin((prev) => prev.slice(0, -1));
  }

  return (
    <main className="flex min-h-[100dvh] flex-col items-center justify-between bg-[#262421] px-6 py-10 safe-top safe-bottom">
      <div className="mt-6 flex flex-col items-center text-center">
        <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-[#312e2b] ring-2 ring-[#81b64c]/60 shadow-lg">
          <Lock className="h-8 w-8 text-[#81b64c]" />
        </div>
        <h1 className="text-2xl font-extrabold tracking-tight text-white">
          Chess Game Review
        </h1>
        <p className="mt-1.5 max-w-xs text-sm text-[#bababa]">
          Gib deine private PIN ein, um Partien &amp; KI-Analyse freizuschalten.
        </p>
      </div>

      <div className="w-full max-w-xs">
        {/* Hidden-style accessible numeric input for keyboard / iOS autofill */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitPin(pin);
          }}
          className="mb-6 flex flex-col items-center"
        >
          <input
            ref={inputRef}
            type="password"
            inputMode="numeric"
            pattern="[0-9]*"
            maxLength={6}
            value={pin}
            onChange={(e) => {
              const digits = e.target.value.replace(/\D/g, '').slice(0, 6);
              setError(null);
              setPin(digits);
            }}
            placeholder="PIN"
            aria-label="PIN eingeben"
            className="sr-only"
          />

          <div className="flex items-center justify-center gap-3">
            {[0, 1, 2, 3, 4, 5].map((idx) => {
              const filled = idx < pin.length;
              return (
                <div
                  key={idx}
                  className={`h-4 w-4 rounded-full border-2 transition-all duration-150 ${
                    filled
                      ? 'scale-110 border-[#81b64c] bg-[#81b64c]'
                      : idx < 4
                        ? 'border-[#6d6a66] bg-[#312e2b]'
                        : 'border-[#494642] bg-transparent'
                  }`}
                />
              );
            })}
          </div>

          <div className="mt-3 h-5 text-center text-xs font-semibold text-[#ff7769]">
            {error ?? ''}
          </div>
        </form>

        {/* Tactile Mobile Numpad */}
        <div className="grid grid-cols-3 gap-3">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => handleDigit(d)}
              disabled={submitting}
              className="flex h-16 items-center justify-center rounded-2xl bg-[#312e2b] text-2xl font-bold text-white border-b-4 border-[#1e1c1a] active:translate-y-[2px] active:border-b-2 transition-transform"
            >
              {d}
            </button>
          ))}

          <button
            type="button"
            onClick={handleBackspace}
            disabled={submitting || pin.length === 0}
            aria-label="Löschen"
            className="flex h-16 items-center justify-center rounded-2xl bg-[#211f1c] text-[#bababa] border-b-4 border-[#171614] active:translate-y-[2px] disabled:opacity-40"
          >
            <Delete className="h-6 w-6" />
          </button>

          <button
            type="button"
            onClick={() => handleDigit('0')}
            disabled={submitting}
            className="flex h-16 items-center justify-center rounded-2xl bg-[#312e2b] text-2xl font-bold text-white border-b-4 border-[#1e1c1a] active:translate-y-[2px] active:border-b-2 transition-transform"
          >
            0
          </button>

          <button
            type="button"
            onClick={() => void submitPin(pin)}
            disabled={submitting || pin.length < 4}
            aria-label="Entsperren"
            className="btn-chess-primary flex h-16 items-center justify-center rounded-2xl text-base"
          >
            <ShieldCheck className="h-6 w-6" />
          </button>
        </div>
      </div>

      <p className="text-center text-xs text-[#7c7975]">
        Geschützt über sicheres HttpOnly-Session-Cookie
      </p>
    </main>
  );
}

export default function PinPage() {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-[100dvh] items-center justify-center bg-[#262421] text-sm text-[#bababa]">
          Laden…
        </main>
      }
    >
      <PinGateContent />
    </Suspense>
  );
}
