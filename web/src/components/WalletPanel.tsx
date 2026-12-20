import { AddressChip } from './AddressChip';
import { Button } from './Button';
import { Icon } from './Icons';
export function WalletPanel({
  account,
  required,
  role,
  connect,
  busy,
}: {
  account?: string;
  required?: string;
  role: string;
  connect: () => void;
  busy?: boolean;
}) {
  const mismatch = account && required && account !== required;
  return (
    <section className={mismatch ? 'warning signer' : 'notice signer'} aria-label="Signer permissions">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <strong className="flex items-center gap-2">
            <Icon name="wallet" />
            Stellar Testnet · {role}
          </strong>
          <p role={mismatch ? 'alert' : 'status'}>
            {!required
              ? 'Required signer unresolved. Signing is blocked.'
              : !account
                ? 'Connect the required account to sign.'
                : mismatch
                  ? 'Switch to the ' + role + ' account. Signing is blocked.'
                  : 'Connected account matches the required signer.'}
          </p>
        </div>
        {(!account || mismatch) && (
          <Button className="outline-btn small" disabled={busy} onClick={connect}>
            {account ? 'Reconnect wallet' : 'Connect wallet'}
          </Button>
        )}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-6">
        {account && (
          <div>
            Connected <AddressChip value={account} compact label="connected account" />
          </div>
        )}
        {required && (
          <div>
            Required <AddressChip value={required} compact label={'required ' + role} />
          </div>
        )}
      </div>
    </section>
  );
}
