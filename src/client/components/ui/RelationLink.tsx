import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';

interface RelationLinkProps {
  to: string;
  label: string;
}

/**
 * Clickable link for relational foreign-key fields in tables and detail views.
 * Navigates directly to the related record view.
 */
export function RelationLink({ to, label }: RelationLinkProps) {
  return (
    <Link
      to={to}
      className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline font-medium max-w-full truncate"
    >
      <span className="truncate">{label}</span>
      <ArrowUpRight className="w-3 h-3 shrink-0 opacity-75" />
    </Link>
  );
}
