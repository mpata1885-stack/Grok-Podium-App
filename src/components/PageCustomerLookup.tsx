import React, { useState } from 'react';
import {
  CustomerDirectoryEntry,
  findCustomerByName,
} from '../utils/customerDirectory';
import { CustomerLookupPanel, CustomerLookupSavePayload } from './CustomerLookupPanel';
import { CustomerNameLookup } from './CustomerNameLookup';

interface PageCustomerLookupProps {
  directory: CustomerDirectoryEntry[];
  pageLabel: string;
  query: string;
  onQueryChange: (value: string) => void;
  onSave?: (payload: CustomerLookupSavePayload, entry: CustomerDirectoryEntry) => Promise<void>;
  placeholder?: string;
  extraDetails?: (entry: CustomerDirectoryEntry) => React.ReactNode;
}

export const PageCustomerLookup: React.FC<PageCustomerLookupProps> = ({
  directory,
  pageLabel,
  query,
  onQueryChange,
  onSave,
  placeholder,
  extraDetails,
}) => {
  const [selected, setSelected] = useState<CustomerDirectoryEntry | null>(null);
  const live = selected
    ? findCustomerByName(directory, selected.customerName) || selected
    : null;

  return (
    <div className="space-y-3">
      <CustomerNameLookup
        directory={directory}
        value={query}
        onChange={(value) => {
          onQueryChange(value);
          if (!value.trim()) setSelected(null);
        }}
        onSelect={(entry) => {
          setSelected(entry);
          onQueryChange(entry.customerName);
        }}
        placeholder={placeholder}
        id={`name-lookup-${pageLabel.replace(/\s+/g, '-').toLowerCase()}`}
      />
      {live && (
        <CustomerLookupPanel
          entry={live}
          pageLabel={pageLabel}
          extraDetails={extraDetails ? extraDetails(live) : undefined}
          onSave={
            onSave
              ? async (payload) => {
                  await onSave(payload, live);
                }
              : undefined
          }
        />
      )}
    </div>
  );
};
