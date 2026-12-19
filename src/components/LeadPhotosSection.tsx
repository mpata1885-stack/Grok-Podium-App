import React, { useEffect, useRef, useState } from 'react';
import { onSnapshot, query, where } from 'firebase/firestore';
import {
  AlertCircle,
  Camera,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  Image as ImageIcon,
  Loader2,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  auth,
  deleteEntityPhoto,
  loadEntityPhotoDataUrl,
  makePhotoEntityKey,
  mapPhotoDoc,
  SHARED_WORKSPACE_ID,
  syncEntityPhotoCount,
  updateEntityPhotoCaption,
  uploadEntityPhoto,
  workspaceCollection,
} from '../firebase';
import { LeadPhoto, PhotoEntityType, VALIDATION_LIMITS } from '../types/hvac';
import {
  dataUrlToBlob,
  formatFileSize,
  prepareAttachmentFile,
} from '../utils/photoCompression';

interface LeadPhotosSectionProps {
  entityType: PhotoEntityType;
  entityId: string | undefined;
  reportedPhotoCount?: number;
  title?: string;
  compact?: boolean;
  mode?: 'photos' | 'documents';
  allowPdf?: boolean;
}

export const LeadPhotosSection: React.FC<LeadPhotosSectionProps> = ({
  entityType,
  entityId,
  reportedPhotoCount,
  title = 'Job & Site Photos',
  compact = false,
  mode = 'photos',
  allowPdf = false,
}) => {
  const isDocumentsMode = mode === 'documents' || allowPdf;
  const pdfEnabled = allowPdf || mode === 'documents';

  const [photos, setPhotos] = useState<LeadPhoto[]>([]);
  const [loading, setLoading] = useState(Boolean(entityId));
  const [uploadingCount, setUploadingCount] = useState(0);
  const [error, setError] = useState('');
  const [dragActive, setDragActive] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [captionDraft, setCaptionDraft] = useState('');
  const [savingCaption, setSavingCaption] = useState(false);
  const [activePdfUrl, setActivePdfUrl] = useState<string | null>(null);
  const [loadingPdf, setLoadingPdf] = useState(false);
  const [pdfLoadError, setPdfLoadError] = useState('');

  const fileInputRef = useRef<HTMLInputElement>(null);
  const lastSyncedCountRef = useRef<number | null>(null);

  useEffect(() => {
    lastSyncedCountRef.current = null;
    if (!entityId) {
      setPhotos([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError('');
    const entityKey = makePhotoEntityKey(entityType, entityId);
    const q = query(
      workspaceCollection(SHARED_WORKSPACE_ID, 'photos'),
      where('workspaceId', '==', SHARED_WORKSPACE_ID),
      where('entityKey', '==', entityKey)
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((docSnap) =>
          mapPhotoDoc(docSnap.id, docSnap.data() as Record<string, unknown>)
        );
        list.sort((a, b) => b.createdAtMs - a.createdAtMs);
        setPhotos(list);
        setLoading(false);

        if (
          reportedPhotoCount !== undefined &&
          list.length !== reportedPhotoCount &&
          lastSyncedCountRef.current !== list.length
        ) {
          lastSyncedCountRef.current = list.length;
          void syncEntityPhotoCount(SHARED_WORKSPACE_ID, entityType, entityId, list.length);
        }
      },
      (err) => {
        console.error('Failed loading attachments:', err);
        setError(
          isDocumentsMode
            ? 'Unable to load documents right now.'
            : 'Unable to load photos right now.'
        );
        setLoading(false);
      }
    );

    return () => unsub();
  }, [entityType, entityId, reportedPhotoCount, isDocumentsMode]);

  const activePhoto = lightboxIndex !== null ? photos[lightboxIndex] || null : null;
  const activeIsPdf = activePhoto?.mimeType === 'application/pdf';

  useEffect(() => {
    if (lightboxIndex === null) return;
    const current = photos[lightboxIndex];
    if (!current) {
      setLightboxIndex(null);
      return;
    }
    setCaptionDraft(current.caption);
  }, [lightboxIndex, photos]);

  // Assemble Blob URL when previewing a PDF (handles both single-doc & chunked multi-MB PDFs)
  useEffect(() => {
    if (!activePhoto || activePhoto.mimeType !== 'application/pdf') {
      setActivePdfUrl(null);
      setLoadingPdf(false);
      setPdfLoadError('');
      return;
    }

    let cancelled = false;
    let createdObjectUrl: string | null = null;
    setLoadingPdf(true);
    setPdfLoadError('');
    setActivePdfUrl(null);

    void (async () => {
      try {
        const fullDataUrl = await loadEntityPhotoDataUrl(SHARED_WORKSPACE_ID, activePhoto);
        if (cancelled) return;
        if (!fullDataUrl) {
          setPdfLoadError('PDF data could not be loaded.');
          setLoadingPdf(false);
          return;
        }
        const blob = dataUrlToBlob(fullDataUrl, 'application/pdf');
        createdObjectUrl = URL.createObjectURL(blob);
        setActivePdfUrl(createdObjectUrl);
        setLoadingPdf(false);
      } catch (err) {
        if (cancelled) return;
        console.error('Failed loading PDF document:', err);
        setPdfLoadError('Unable to load this PDF document right now.');
        setLoadingPdf(false);
      }
    })();

    return () => {
      cancelled = true;
      if (createdObjectUrl) {
        URL.revokeObjectURL(createdObjectUrl);
      }
    };
  }, [activePhoto]);

  useEffect(() => {
    if (lightboxIndex === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLightboxIndex(null);
      } else if (e.key === 'ArrowRight' && photos.length > 1) {
        setLightboxIndex((prev) => (prev === null ? null : (prev + 1) % photos.length));
      } else if (e.key === 'ArrowLeft' && photos.length > 1) {
        setLightboxIndex((prev) =>
          prev === null ? null : (prev - 1 + photos.length) % photos.length
        );
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [lightboxIndex, photos.length]);

  const handleFilesSelected = async (fileList: FileList | File[] | null) => {
    if (!entityId || !fileList || fileList.length === 0) return;
    const user = auth.currentUser;
    if (!user) {
      setError(
        isDocumentsMode
          ? 'You must be signed in to upload documents.'
          : 'You must be signed in to upload photos.'
      );
      return;
    }

    const files = Array.from(fileList);
    setError('');
    setUploadingCount(files.length);

    let successCount = 0;
    const failures: string[] = [];

    for (const file of files) {
      try {
        const prepared = await prepareAttachmentFile(file, pdfEnabled);
        await uploadEntityPhoto(user.uid, {
          entityType,
          entityId,
          fileName: prepared.fileName,
          caption: '',
          mimeType: prepared.mimeType,
          dataUrl: prepared.dataUrl,
          width: prepared.width,
          height: prepared.height,
          sizeBytes: prepared.sizeBytes,
          uploadedByEmail: user.email || '',
        });
        successCount += 1;
      } catch (err) {
        failures.push(err instanceof Error ? err.message : `Failed uploading ${file.name}`);
      }
    }

    setUploadingCount(0);
    if (successCount > 0) {
      const nextCount = photos.length + successCount;
      lastSyncedCountRef.current = nextCount;
      void syncEntityPhotoCount(SHARED_WORKSPACE_ID, entityType, entityId, nextCount);
    }
    if (failures.length > 0) {
      setError(failures[0]);
    }
  };

  const handleDelete = async (photo: LeadPhoto) => {
    if (!entityId || deletingId) return;
    setDeletingId(photo.id);
    setError('');
    try {
      await deleteEntityPhoto(SHARED_WORKSPACE_ID, photo.id, photo.chunkCount || 0);
      const nextCount = Math.max(0, photos.length - 1);
      lastSyncedCountRef.current = nextCount;
      void syncEntityPhotoCount(SHARED_WORKSPACE_ID, entityType, entityId, nextCount);
      if (lightboxIndex !== null) {
        if (nextCount === 0) {
          setLightboxIndex(null);
        } else if (lightboxIndex >= nextCount) {
          setLightboxIndex(nextCount - 1);
        }
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : isDocumentsMode
            ? 'Unable to delete document.'
            : 'Unable to delete photo.'
      );
    } finally {
      setDeletingId(null);
    }
  };

  const handleSaveCaption = async () => {
    if (lightboxIndex === null) return;
    const current = photos[lightboxIndex];
    if (!current || captionDraft.trim() === current.caption.trim()) return;
    setSavingCaption(true);
    try {
      await updateEntityPhotoCaption(SHARED_WORKSPACE_ID, current.id, captionDraft.trim());
    } finally {
      setSavingCaption(false);
    }
  };

  const downloadHref = activeIsPdf ? activePdfUrl || undefined : activePhoto?.dataUrl;

  return (
    <div className={compact ? 'space-y-2.5' : 'pt-4 border-t border-slate-200 space-y-3'}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {isDocumentsMode ? (
            <FileText className="w-4 h-4 text-emerald-700" />
          ) : (
            <Camera className="w-4 h-4 text-blue-700" />
          )}
          <h3 className="text-xs font-bold text-slate-900">
            {title} {entityId ? `(${photos.length})` : ''}
          </h3>
        </div>

        {entityId && (
          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept={pdfEnabled ? 'image/*,application/pdf,.pdf' : 'image/*'}
              multiple
              className="hidden"
              onChange={(e) => {
                void handleFilesSelected(e.target.files);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              disabled={uploadingCount > 0}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors cursor-pointer disabled:opacity-50"
            >
              {uploadingCount > 0 ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              <span>
                {uploadingCount > 0
                  ? `Uploading ${uploadingCount}...`
                  : isDocumentsMode
                    ? 'Upload Documents'
                    : 'Upload Photos'}
              </span>
            </button>
          </div>
        )}
      </div>

      {!entityId ? (
        <div className="p-3 bg-slate-50 border border-dashed border-slate-300 rounded-md text-xs text-slate-600">
          {isDocumentsMode
            ? 'Save this record first to attach Mass Save PDFs, rebate forms, or photos.'
            : 'Save this record first to attach site, equipment, or Mass Save photos.'}
        </div>
      ) : (
        <>
          {error && (
            <div className="p-2.5 bg-red-50 border border-red-200 rounded-md flex items-start gap-2 text-xs text-red-700">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {/* Drag-and-Drop Upload Zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              void handleFilesSelected(e.dataTransfer.files);
            }}
            className={`rounded-md border border-dashed p-3 transition-colors ${
              dragActive
                ? 'border-blue-600 bg-blue-50/70'
                : 'border-slate-300 bg-slate-50/60'
            }`}
          >
            {loading ? (
              <div className="py-4 flex items-center justify-center gap-2 text-xs text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin text-blue-700" />
                <span>{isDocumentsMode ? 'Loading documents...' : 'Loading photos...'}</span>
              </div>
            ) : photos.length === 0 ? (
              <div className="py-3 text-center space-y-1.5">
                {isDocumentsMode ? (
                  <FileText className="w-5 h-5 text-slate-400 mx-auto" />
                ) : (
                  <ImageIcon className="w-5 h-5 text-slate-400 mx-auto" />
                )}
                <p className="text-xs font-medium text-slate-700">
                  {isDocumentsMode ? 'No documents uploaded yet' : 'No photos uploaded yet'}
                </p>
                <p className="text-[11px] text-slate-500">
                  {isDocumentsMode
                    ? 'Drag & drop pictures or PDFs here, or click Upload Documents (Mass Save rebate forms, Heat Loan PDFs, equipment photos).'
                    : 'Drag & drop photos here, or click Upload Photos (equipment tags, electrical panel, ductwork, Mass Save forms).'}
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                {photos.map((photo, index) => {
                  const isPdf = photo.mimeType === 'application/pdf';
                  return (
                    <div
                      key={photo.id}
                      className="group relative bg-white border border-slate-200 rounded-md overflow-hidden shadow-2xs"
                    >
                      <button
                        type="button"
                        onClick={() => setLightboxIndex(index)}
                        className="block w-full aspect-[4/3] bg-slate-100 overflow-hidden cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-600"
                      >
                        {isPdf ? (
                          <div className="w-full h-full bg-gradient-to-br from-rose-50 via-white to-slate-50 flex flex-col items-center justify-center gap-1.5 p-3">
                            <div className="w-10 h-10 rounded-lg bg-rose-100 border border-rose-200 flex items-center justify-center text-rose-700 group-hover:scale-105 transition-transform">
                              <FileText className="w-5 h-5" />
                            </div>
                            <span className="px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider rounded bg-rose-700 text-white">
                              PDF
                            </span>
                            {photo.sizeBytes > 0 && (
                              <span className="text-[10px] font-mono tabular-nums text-slate-500">
                                {formatFileSize(photo.sizeBytes)}
                              </span>
                            )}
                          </div>
                        ) : (
                          <img
                            src={photo.dataUrl}
                            alt={photo.caption || photo.fileName}
                            className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-150"
                          />
                        )}
                      </button>
                      <button
                        type="button"
                        disabled={deletingId === photo.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleDelete(photo);
                        }}
                        title={isPdf ? 'Delete document' : 'Delete photo'}
                        aria-label={`Delete ${photo.fileName}`}
                        className="absolute top-1.5 right-1.5 p-1 rounded bg-slate-900/70 hover:bg-red-600 text-white opacity-90 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity cursor-pointer disabled:opacity-50"
                      >
                        {deletingId === photo.id ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Trash2 className="w-3 h-3" />
                        )}
                      </button>
                      <div className="px-2 py-1 border-t border-slate-100">
                        <p
                          className="text-[11px] text-slate-700 truncate font-medium"
                          title={photo.caption || photo.fileName}
                        >
                          {photo.caption || photo.fileName}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}

      {/* Full-Screen Photo / PDF Document Lightbox */}
      {activePhoto && lightboxIndex !== null && (
        <div
          className="fixed inset-0 z-[70] bg-slate-950/85 flex items-center justify-center p-4"
          onClick={() => setLightboxIndex(null)}
        >
          <div
            className="w-full max-w-4xl bg-white rounded-lg overflow-hidden shadow-2xl border border-slate-200 flex flex-col max-h-[92vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-2.5 bg-slate-900 text-white flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold truncate">{activePhoto.fileName}</p>
                <p className="text-[11px] text-slate-300 font-mono tabular-nums">
                  {activeIsPdf ? 'PDF Document' : isDocumentsMode ? 'Document' : 'Photo'}{' '}
                  {lightboxIndex + 1} of {photos.length}
                  {activePhoto.sizeBytes > 0 && activeIsPdf
                    ? ` · ${formatFileSize(activePhoto.sizeBytes)}`
                    : ''}
                  {activePhoto.uploadedByEmail ? ` · ${activePhoto.uploadedByEmail}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {downloadHref && (
                  <a
                    href={downloadHref}
                    download={activePhoto.fileName || (activeIsPdf ? 'document.pdf' : 'photo.jpg')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-slate-700 hover:bg-slate-600 rounded transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download</span>
                  </a>
                )}
                <button
                  type="button"
                  disabled={deletingId === activePhoto.id}
                  onClick={() => void handleDelete(activePhoto)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded transition-colors cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>
                <button
                  type="button"
                  onClick={() => setLightboxIndex(null)}
                  aria-label="Close document viewer"
                  className="p-1.5 text-slate-300 hover:text-white rounded cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="relative flex-1 bg-slate-950 flex items-center justify-center min-h-[260px] overflow-hidden">
              {photos.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setLightboxIndex((lightboxIndex - 1 + photos.length) % photos.length)
                  }
                  aria-label="Previous item"
                  className="absolute left-3 z-10 p-2 rounded-full bg-slate-900/75 hover:bg-slate-800 text-white cursor-pointer"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              )}

              {activeIsPdf ? (
                loadingPdf ? (
                  <div className="py-12 flex flex-col items-center gap-2 text-slate-300 text-xs">
                    <Loader2 className="w-6 h-6 animate-spin text-sky-400" />
                    <span>Loading PDF document...</span>
                  </div>
                ) : pdfLoadError ? (
                  <div className="p-6 text-center space-y-2 text-slate-200">
                    <AlertCircle className="w-6 h-6 text-rose-400 mx-auto" />
                    <p className="text-xs">{pdfLoadError}</p>
                  </div>
                ) : activePdfUrl ? (
                  <iframe
                    src={activePdfUrl}
                    title={activePhoto.fileName}
                    className="w-full h-[68vh] bg-white border-0"
                  />
                ) : null
              ) : (
                <img
                  src={activePhoto.dataUrl}
                  alt={activePhoto.caption || activePhoto.fileName}
                  className="max-w-full max-h-[68vh] object-contain"
                />
              )}

              {photos.length > 1 && (
                <button
                  type="button"
                  onClick={() => setLightboxIndex((lightboxIndex + 1) % photos.length)}
                  aria-label="Next item"
                  className="absolute right-3 z-10 p-2 rounded-full bg-slate-900/75 hover:bg-slate-800 text-white cursor-pointer"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              )}
            </div>

            <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center gap-2">
              <input
                type="text"
                maxLength={VALIDATION_LIMITS.photoCaptionMax}
                value={captionDraft}
                onChange={(e) => setCaptionDraft(e.target.value)}
                onBlur={() => void handleSaveCaption()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.currentTarget.blur();
                  }
                }}
                placeholder={
                  isDocumentsMode
                    ? 'Add a label or note (e.g., Signed Mass Save rebate form, Heat Loan packet, equipment tag)...'
                    : 'Add a caption (e.g., Existing oil boiler, 200A panel, outdoor condenser location)...'
                }
                className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
              />
              <button
                type="button"
                disabled={savingCaption || captionDraft.trim() === activePhoto.caption.trim()}
                onClick={() => void handleSaveCaption()}
                className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-40 cursor-pointer"
              >
                {savingCaption ? 'Saving...' : 'Save Label'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
