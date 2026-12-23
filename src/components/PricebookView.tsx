import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Archive, Loader2, Plus, RefreshCw, Save, Search, Upload } from 'lucide-react';
import {
  archivePricebookItem,
  createPricebookItem,
  fetchPricebook,
  importPricebook,
  syncPodiumProducts,
  updatePricebookItem,
} from '../dataClient';
import type { PricebookItem } from '../types/estimates';
import { formatMoney } from '../utils/estimateMath';

interface PricebookViewProps {
  onToast: (message: string) => void;
}

const emptyDraft = {
  name: '',
  description: '',
  price: '',
  category: '',
  xid: '',
};

const PAGE_SIZE = 50;

export const PricebookView: React.FC<PricebookViewProps> = ({ onToast }) => {
  const [items, setItems] = useState<PricebookItem[]>([]);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [categories, setCategories] = useState<string[]>([]);
  const [offset, setOffset] = useState(0);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<'sync' | 'save' | 'import' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<{
    count: number;
    lastSyncAt: string | null;
    lastSyncError: string | null;
    lastSyncCount: number;
  }>({ count: 0, lastSyncAt: null, lastSyncError: null, lastSyncCount: 0 });
  const [draft, setDraft] = useState(emptyDraft);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [importText, setImportText] = useState('');
  const [showImport, setShowImport] = useState(false);

  const load = useCallback(async (q = query, nextOffset = offset, nextCategory = category) => {
    setLoading(true);
    setError(null);
    try {
      const result = await fetchPricebook(q, false, {
        limit: PAGE_SIZE,
        offset: nextOffset,
        category: nextCategory,
      });
      setItems(result.items);
      setTotal(result.total ?? result.items.length);
      setCategories(result.categories || []);
      setStatus({
        count: result.count,
        lastSyncAt: result.lastSyncAt,
        lastSyncError: result.lastSyncError,
        lastSyncCount: result.lastSyncCount,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load the Pricebook.');
    } finally {
      setLoading(false);
    }
  }, [query, offset, category]);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      void load(query, offset, category);
    }, 180);
    return () => window.clearTimeout(handle);
  }, [load, query, offset, category]);

  const filtered = useMemo(() => items, [items]);

  const startEdit = (item: PricebookItem) => {
    setEditingId(item.id);
    setDraft({
      name: item.name,
      description: item.description,
      price: String(item.price),
      category: item.category,
      xid: item.xid,
    });
  };

  const resetDraft = () => {
    setEditingId(null);
    setDraft(emptyDraft);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-blue-950">HVAC Pricebook</h2>
          <p className="text-xs text-slate-600 mt-1">
            Sync products from Podium, then add or import any HVAC items that do not appear in `/v4/products`.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => {
              setBusy('sync');
              void syncPodiumProducts()
                .then((result) => {
                  onToast(result.message);
                  return load(query, offset, category);
                })
                .catch((err) => {
                  const message = err instanceof Error ? err.message : 'Pricebook sync failed.';
                  setError(message);
                  onToast(message);
                })
                .finally(() => setBusy(null));
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-60 cursor-pointer"
          >
            {busy === 'sync' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            Sync from Podium
          </button>
          <button
            type="button"
            onClick={() => setShowImport((prev) => !prev)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-blue-800 bg-white hover:bg-blue-50 border border-blue-200 rounded-md cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            Import CSV / JSON
          </button>
        </div>
      </div>

      <div className="grid gap-3 grid-cols-1 sm:grid-cols-3 text-xs">
        <div className="rounded-md border border-logo-sky/40 bg-white px-3 py-2">
          <div className="text-[11px] font-semibold text-blue-800">Active items</div>
          <div className="mt-0.5 font-semibold text-slate-900">{status.count}</div>
        </div>
        <div className="rounded-md border border-logo-sky/40 bg-white px-3 py-2">
          <div className="text-[11px] font-semibold text-blue-800">Last Podium sync</div>
          <div className="mt-0.5 font-medium text-slate-800">
            {status.lastSyncAt ? new Date(status.lastSyncAt).toLocaleString() : 'Never'}
          </div>
        </div>
        <div className="rounded-md border border-logo-sky/40 bg-white px-3 py-2">
          <div className="text-[11px] font-semibold text-blue-800">Last Podium product count</div>
          <div className="mt-0.5 font-medium text-slate-800">{status.lastSyncCount}</div>
        </div>
      </div>

      {status.lastSyncError ? (
        <div role="alert" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          {status.lastSyncError}
        </div>
      ) : null}
      {error ? (
        <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
          {error}
        </div>
      ) : null}

      {showImport ? (
        <div className="rounded-lg border border-logo-sky/40 bg-white p-4 space-y-3">
          <h3 className="text-sm font-bold text-blue-950">Bulk import</h3>
          <p className="text-xs text-slate-600">
            Paste CSV with headers such as name, description, price, category, xid — or a JSON array of items.
          </p>
          <textarea
            value={importText}
            onChange={(e) => setImportText(e.target.value)}
            rows={6}
            className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
            placeholder={'name,description,price,category\nCarrier 3-ton condenser,16 SEER,4200,Equipment'}
          />
          <button
            type="button"
            disabled={busy !== null || !importText.trim()}
            onClick={() => {
              setBusy('import');
              const trimmed = importText.trim();
              const payload = trimmed.startsWith('[') || trimmed.startsWith('{') ? { json: trimmed } : { csv: trimmed };
              void importPricebook(payload)
                .then((result) => {
                  onToast(`Imported ${result.imported} Pricebook item${result.imported === 1 ? '' : 's'}.`);
                  setImportText('');
                  setShowImport(false);
                  return load(query, offset, category);
                })
                .catch((err) => onToast(err instanceof Error ? err.message : 'Import failed.'))
                .finally(() => setBusy(null));
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-60 cursor-pointer"
          >
            {busy === 'import' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
            Import items
          </button>
        </div>
      ) : null}

      <div className="rounded-lg border border-logo-sky/40 bg-white p-4 space-y-3">
        <h3 className="text-sm font-bold text-blue-950">{editingId ? 'Edit item' : 'Add item'}</h3>
        <div className="grid gap-2 grid-cols-1 md:grid-cols-2">
          <input
            value={draft.name}
            onChange={(e) => setDraft((prev) => ({ ...prev, name: e.target.value }))}
            placeholder="Item name"
            className="text-xs border border-slate-300 rounded-md px-3 py-2"
          />
          <input
            value={draft.price}
            onChange={(e) => setDraft((prev) => ({ ...prev, price: e.target.value }))}
            placeholder="Unit price"
            className="text-xs border border-slate-300 rounded-md px-3 py-2"
          />
          <input
            value={draft.category}
            onChange={(e) => setDraft((prev) => ({ ...prev, category: e.target.value }))}
            placeholder="Category"
            className="text-xs border border-slate-300 rounded-md px-3 py-2"
          />
          <input
            value={draft.xid}
            onChange={(e) => setDraft((prev) => ({ ...prev, xid: e.target.value }))}
            placeholder="SKU / external ID"
            className="text-xs border border-slate-300 rounded-md px-3 py-2"
          />
        </div>
        <textarea
          value={draft.description}
          onChange={(e) => setDraft((prev) => ({ ...prev, description: e.target.value }))}
          placeholder="Description, efficiency, warranty, or Mass Save notes"
          rows={2}
          className="w-full text-xs border border-slate-300 rounded-md px-3 py-2"
        />
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy !== null || !draft.name.trim()}
            onClick={() => {
              setBusy('save');
              const payload = {
                name: draft.name,
                description: draft.description,
                price: Number(draft.price) || 0,
                category: draft.category,
                xid: draft.xid,
              };
              const action = editingId
                ? updatePricebookItem(editingId, payload)
                : createPricebookItem(payload);
              void action
                .then(() => {
                  onToast(editingId ? 'Pricebook item updated.' : 'Pricebook item added.');
                  resetDraft();
                  return load(query, offset, category);
                })
                .catch((err) => onToast(err instanceof Error ? err.message : 'Could not save item.'))
                .finally(() => setBusy(null));
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-60 cursor-pointer"
          >
            {busy === 'save' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : editingId ? <Save className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            {editingId ? 'Save changes' : 'Add item'}
          </button>
          {editingId ? (
            <button
              type="button"
              onClick={resetDraft}
              className="px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md cursor-pointer"
            >
              Cancel
            </button>
          ) : null}
        </div>
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setOffset(0);
            }}
            placeholder="Search Pricebook items"
            className="w-full pl-8 pr-3 py-2 text-xs border border-slate-300 rounded-md bg-white"
          />
        </div>
        <select
          value={category}
          onChange={(e) => {
            setCategory(e.target.value);
            setOffset(0);
          }}
          className="sm:w-56 text-xs border border-slate-300 rounded-md px-3 py-2 bg-white"
        >
          <option value="">All categories</option>
          {categories.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </select>
      </div>

      {loading ? (
        <div className="h-32 flex items-center justify-center gap-2 text-sm text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin text-blue-700" />
          Loading Pricebook...
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-white px-4 py-10 text-center text-sm text-slate-500">
          No Pricebook items yet. Sync from Podium, add an item, or import a CSV/JSON file.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-logo-sky/40 bg-white">
          <table className="w-full text-left text-xs">
            <thead className="bg-blue-50 text-[11px] text-blue-800">
              <tr>
                <th className="px-3 py-2 font-semibold">Item</th>
                <th className="px-3 py-2 font-semibold">Category</th>
                <th className="px-3 py-2 font-semibold">Price</th>
                <th className="px-3 py-2 font-semibold">Source</th>
                <th className="px-3 py-2 font-semibold"> </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((item) => (
                <tr key={item.id}>
                  <td className="px-3 py-2">
                    <div className="font-semibold text-slate-900">{item.name}</div>
                    <div className="text-slate-500 line-clamp-2">{item.description || 'No description'}</div>
                  </td>
                  <td className="px-3 py-2 text-slate-600">{item.category || '—'}</td>
                  <td className="px-3 py-2 font-mono tabular-nums text-slate-800">{formatMoney(item.price)}</td>
                  <td className="px-3 py-2 text-slate-600">{item.source}</td>
                  <td className="px-3 py-2">
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => startEdit(item)}
                        className="px-2 py-1 text-[11px] font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded-md cursor-pointer"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void archivePricebookItem(item.id)
                            .then(() => {
                              onToast(`Archived ${item.name}.`);
                              return load(query, offset, category);
                            })
                            .catch((err) => onToast(err instanceof Error ? err.message : 'Could not archive item.'));
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-slate-700 bg-white border border-slate-300 rounded-md cursor-pointer"
                      >
                        <Archive className="w-3 h-3" />
                        Archive
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!loading && filtered.length > 0 ? (
        <div className="flex items-center justify-between text-xs text-slate-600">
          <span>
            {offset + 1}–{Math.min(offset + filtered.length, total)} of {total}
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={offset <= 0}
              onClick={() => setOffset((prev) => Math.max(0, prev - PAGE_SIZE))}
              className="px-3 py-1.5 font-semibold text-blue-800 bg-white border border-blue-200 rounded-md disabled:opacity-50 cursor-pointer"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={offset + PAGE_SIZE >= total}
              onClick={() => setOffset((prev) => prev + PAGE_SIZE)}
              className="px-3 py-1.5 font-semibold text-blue-800 bg-white border border-blue-200 rounded-md disabled:opacity-50 cursor-pointer"
            >
              Next
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
};
