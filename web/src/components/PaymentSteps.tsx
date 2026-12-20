export function PaymentSteps({ step }: { step: 1 | 2 }) {
  return (
    <ol className="payment-steps" aria-label="Payment stages">
      <li aria-current={step === 1 ? 'step' : undefined}>
        01 · Approve Payment Terms<small>0 funds moved</small>
      </li>
      <li aria-current={step === 2 ? 'step' : undefined}>
        02 · Pay Approved Invoice<small>Direct wallet transfer</small>
      </li>
    </ol>
  );
}
