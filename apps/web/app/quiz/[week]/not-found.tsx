import Link from 'next/link';

export default function QuizNotFound() {
  return (
    <div className="mx-auto mt-16 max-w-md text-center">
      <p className="font-mono text-sm text-accent-text">404</p>
      <h1 className="mt-1 text-xl font-semibold">No quiz for that week</h1>
      <p className="mt-2 text-sm text-muted">
        A new quiz comes out every Sunday at 10:00 IST, and past weeks stay open for practice.
      </p>
      <Link
        href="/quiz"
        className="mt-5 inline-flex min-h-9 items-center rounded-md bg-accent px-4 text-sm font-medium text-accent-fg"
      >
        This week’s quiz
      </Link>
    </div>
  );
}
