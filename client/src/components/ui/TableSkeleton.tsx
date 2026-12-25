import React from 'react';
import { Skeleton } from '@/components/ui/skeleton';

export interface TableSkeletonProps {
  /** Nombre de colonnes du tableau */
  columns: number;
  /** Nombre de lignes squelettes affichées pendant le chargement */
  rows?: number;
  /** Hauteur optionnelle de chaque ligne */
  rowClassName?: string;
}

/**
 * Squelette de chargement réutilisable à placer dans un <tbody> / <TableBody>
 * pendant le chargement asynchrone d'un tableau SCODI.
 */
export const TableSkeleton: React.FC<TableSkeletonProps> = ({
  columns,
  rows = 6,
  rowClassName = 'h-12',
}) => {
  const safeCols = Math.max(1, columns);
  const safeRows = Math.max(1, rows);
  return (
    <>
      {Array.from({ length: safeRows }).map((_, rowIdx) => (
        <tr
          key={`sk-row-${rowIdx}`}
          className={`${rowClassName} border-b border-slate-100`}
          aria-hidden="true"
        >
          {Array.from({ length: safeCols }).map((__, colIdx) => {
            const widthClass =
              colIdx === 0
                ? 'w-24'
                : colIdx === safeCols - 1
                  ? 'w-16 ml-auto'
                  : (rowIdx + colIdx) % 3 === 0
                    ? 'w-4/5'
                    : (rowIdx + colIdx) % 2 === 0
                      ? 'w-3/5'
                      : 'w-2/3';
            return (
              <td key={`sk-cell-${rowIdx}-${colIdx}`} className="px-3 py-2.5 align-middle">
                <Skeleton className={`h-3.5 ${widthClass}`} />
              </td>
            );
          })}
        </tr>
      ))}
    </>
  );
};

export default TableSkeleton;
