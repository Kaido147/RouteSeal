import { STELLAR_TESTNET_PASSPHRASE, WALLET_CONNECT_LABEL } from './lib/wallet';

export function App() {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <div
        role="banner"
        className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 text-center text-xs font-medium text-amber-200"
      >
        Stellar Testnet Demo — Demo Issuer Mode — Non-Custodial / No Escrow (Direct Atomic
        Buyer-to-Recipient Settlement)
      </div>

      <header className="border-b border-slate-800 bg-slate-900/60">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-white">RouteSeal</h1>
            <p className="text-xs text-slate-400">
              Verified Settlement Routing &amp; Mandate Proof on Stellar
            </p>
          </div>
          <button
            type="button"
            disabled
            title="Wallet connection will be wired in subsequent feature work"
            className="cursor-not-allowed rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-sm font-medium text-slate-300 opacity-75"
          >
            {WALLET_CONNECT_LABEL}
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-6 py-12">
        <section className="rounded-xl border border-slate-800 bg-slate-900/40 p-6">
          <h2 className="text-base font-semibold text-white">Web Foundation Ready</h2>
          <p className="mt-2 text-sm text-slate-300">
            Minimal React + TypeScript + Tailwind CSS + Stellar SDK foundation shell.
          </p>
          <p className="mt-3 text-xs text-slate-400">
            Network Passphrase:{' '}
            <code className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200">
              {STELLAR_TESTNET_PASSPHRASE}
            </code>
          </p>
        </section>
      </main>
    </div>
  );
}

export default App;
