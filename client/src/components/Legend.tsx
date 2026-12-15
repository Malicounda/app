import React from 'react';

export interface DynamicLegendItem {
  key: string;
  label: string;
  color: string;
}

type LegendProps = {
  showStatuses?: boolean;
  showZics?: boolean;
  showAmodiees?: boolean;
  showParcVisite?: boolean;
  showRegulation?: boolean;
  // Optional custom colors for statuses
  statusColors?: {
    open?: string;      // default #34D399
    partial?: string;   // default #FBBF24
    closed?: string;    // default #EF4444
  };
  // Optional colors for ZICs / Amodiées / Parcs / Régulation
  zicsColor?: string;       // default #3B82F6
  amodieesColor?: string;   // default #F472B6
  parcVisiteColor?: string; // default #f59e0b
  regulationColor?: string; // default #dc2626
  // Dynamic legend items driven by zone_types & protected_zone_types
  dynamicItems?: DynamicLegendItem[];
};

const Legend: React.FC<LegendProps> = ({
  showStatuses = false,
  showZics = false,
  showAmodiees = false,
  showParcVisite = false,
  showRegulation = false,
  statusColors,
  zicsColor,
  amodieesColor,
  parcVisiteColor,
  regulationColor,
  dynamicItems,
}) => {
  const open = statusColors?.open || '#34D399';
  const partial = statusColors?.partial || '#FBBF24';
  const closed = statusColors?.closed || '#EF4444';
  const zic = zicsColor || '#3B82F6';
  const amo = amodieesColor || '#F472B6';
  const parc = parcVisiteColor || '#f59e0b';
  const reg = regulationColor || '#dc2626';

  const hasDynamicItems = Array.isArray(dynamicItems);
  const itemsToRender: DynamicLegendItem[] = hasDynamicItems
    ? dynamicItems!
    : [
        ...(showZics ? [{ key: 'zic', label: 'ZIC', color: zic }] : []),
        ...(showAmodiees ? [{ key: 'amodiee', label: 'Zone amodiée', color: amo }] : []),
        ...(showParcVisite ? [{ key: 'parc_visite', label: 'Parc de visite', color: parc }] : []),
        ...(showRegulation ? [{ key: 'regulation', label: 'Zone de régulation', color: reg }] : []),
      ];

  return (
    <div
      className="info legend"
      id="legend"
      style={{ maxHeight: '50vh', overflowY: 'auto', maxWidth: 'min(260px, calc(100vw - 2rem))' }}
    >
      {showStatuses && (
        <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: 6, marginBottom: itemsToRender.length > 0 ? 6 : 0 }}>
          <div style={{ width: 14, height: 14, background: open, borderRadius: 2, border: '1px solid rgba(0,0,0,0.15)' }} />
          <div>Ouverte</div>
          <div style={{ width: 14, height: 14, background: partial, borderRadius: 2, border: '1px solid rgba(0,0,0,0.15)' }} />
          <div>Partiellement ouverte</div>
          <div style={{ width: 14, height: 14, background: closed, borderRadius: 2, border: '1px solid rgba(0,0,0,0.15)' }} />
          <div>Fermée</div>
        </div>
      )}
      {itemsToRender.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: 6, alignItems: 'center' }}>
          {itemsToRender.map((item) => (
            <React.Fragment key={item.key}>
              <div
                style={{
                  width: 14,
                  height: 14,
                  background: item.color || '#0ea5e9',
                  borderRadius: 2,
                  border: '1px solid rgba(0,0,0,0.18)',
                }}
              />
              <div style={{ fontSize: 12, lineHeight: 1.25 }}>{item.label}</div>
            </React.Fragment>
          ))}
        </div>
      )}
    </div>
  );
};

export default Legend;