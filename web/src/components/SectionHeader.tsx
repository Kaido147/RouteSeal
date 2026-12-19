export function SectionHeader({
  title,
  description,
  kicker,
}: {
  title: string;
  description: string;
  kicker: string;
}) {
  return (
    <div className="space-y-2">
      <p className="eyebrow">{kicker}</p>
      <h1>{title}</h1>
      <p className="max-w-prose text-secondary">{description}</p>
    </div>
  );
}
