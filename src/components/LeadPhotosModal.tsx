import React from 'react';
import { Camera, FileText, X } from 'lucide-react';
import { PhotoEntityType } from '../types/hvac';
import { LeadPhotosSection } from './LeadPhotosSection';

export interface PhotoModalTarget {
  entityType: PhotoEntityType;
  entityId: string;
  customerName: string;
  subtitle?: string;
  photoCount?: number;
  mode?: 'photos' | 'documents';
}

interface LeadPhotosModalProps {
  target: PhotoModalTarget | null;
  onClose: () => void;
}

export const LeadPhotosModal: React.FC<LeadPhotosModalProps> = ({ target, onClose }) => {
  if (!target) return null;

  const isDocuments = target.mode === 'documents';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 backdrop-blur-[1px] p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl max-h-[88vh] bg-white border border-blue-200 rounded-lg shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className={`px-5 py-3.5 text-white flex items-center justify-between gap-3 shrink-0 ${
            isDocuments
              ? 'bg-gradient-to-r from-emerald-900 to-emerald-700'
              : 'bg-gradient-to-r from-blue-900 to-blue-700'
          }`}
        >
          <div className="min-w-0 flex items-center gap-2.5">
            {isDocuments ? (
              <FileText className="w-4 h-4 text-emerald-200 shrink-0" />
            ) : (
              <Camera className="w-4 h-4 text-emerald-200 shrink-0" />
            )}
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-white truncate">
                {isDocuments ? 'Documents' : 'Photos'} — {target.customerName}
              </h2>
              {target.subtitle && (
                <p
                  className={`text-[11px] truncate ${
                    isDocuments ? 'text-emerald-100' : 'text-blue-100'
                  }`}
                >
                  {target.subtitle}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isDocuments ? 'Close documents modal' : 'Close photos modal'}
            className="p-1.5 text-white/80 hover:text-white hover:bg-white/15 rounded-md cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto flex-1">
          <LeadPhotosSection
            entityType={target.entityType}
            entityId={target.entityId}
            reportedPhotoCount={target.photoCount}
            title={isDocuments ? 'Attached Documents (Pictures & PDFs)' : 'Attached Photos'}
            mode={isDocuments ? 'documents' : 'photos'}
            allowPdf={isDocuments}
            compact
          />
        </div>
      </div>
    </div>
  );
};
