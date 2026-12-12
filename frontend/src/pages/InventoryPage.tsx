import { useCallback, useEffect, useState } from 'react';
import {
  Archive,
  ArrowDownUp,
  Edit3,
  History,
  Plus,
  RotateCcw,
  Tag,
  Trash2,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  formatDateTime,
  formatInr,
  paiseToRupeesInput,
  rupeesInputToPaise,
} from '../lib/format';
import { useAuth } from '../context/AuthContext';
import {
  ConfirmDialog,
  EmptyState,
  LoadingSkeleton,
  Modal,
  StatusBadge,
} from '../components/UiPrimitives';

interface Product {
  id: number;
  sku: string;
  name: string;
  category_id: number | null;
  category_name: string | null;
  supplier_id: number | null;
  supplier_name: string | null;
  description: string | null;
  purchase_cost_paise: number | null;
  selling_price_paise: number;
  stock_quantity: number;
  min_stock_threshold: number;
  image_data: string | null;
  is_archived: number;
  created_at: string;
  updated_at: string;
}

interface Category {
  id: number;
  name: string;
  description: string | null;
  product_count?: number;
}

interface Supplier {
  id: number;
  name: string;
}

interface StockMovement {
  id: number;
  sku: string;
  product_name: string;
  movement_type: string;
  quantity_delta: number;
  quantity_before: number;
  quantity_after: number;
  reason: string | null;
  user_display_name: string;
  created_at: string;
}

export function InventoryPage({ globalSearch }: { globalSearch: string }) {
  const { user } = useAuth();
  const canManage = user?.role === 'owner' || user?.role === 'manager';

  const [products, setProducts] = useState<Product[]>([]);
  const [summary, setSummary] = useState<{
    total_products: number;
    low_stock_count: number;
    out_of_stock_count: number;
    inventory_cost_value_paise: number | null;
    inventory_retail_value_paise: number;
  } | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [stockFilter, setStockFilter] = useState('active');
  const [categoryFilter, setCategoryFilter] = useState('all');

  // Product Form Modal
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [sku, setSku] = useState('');
  const [name, setName] = useState('');
  const [categoryId, setCategoryId] = useState<string>('');
  const [supplierId, setSupplierId] = useState<string>('');
  const [description, setDescription] = useState('');
  const [costRupees, setCostRupees] = useState('');
  const [priceRupees, setPriceRupees] = useState('');
  const [stockQty, setStockQty] = useState('0');
  const [minThreshold, setMinThreshold] = useState('5');
  const [imageData, setImageData] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Category quick add & management modal
  const [newCategoryName, setNewCategoryName] = useState('');
  const [addingCat, setAddingCat] = useState(false);
  const [catManagerOpen, setCatManagerOpen] = useState(false);
  const [catEditId, setCatEditId] = useState<number | null>(null);
  const [catEditName, setCatEditName] = useState('');

  // Stock Adjustment Modal
  const [adjustProduct, setAdjustProduct] = useState<Product | null>(null);
  const [adjDirection, setAdjDirection] = useState<'in' | 'out'>('in');
  const [adjQty, setAdjQty] = useState('1');
  const [adjReason, setAdjReason] = useState('');
  const [adjAllowNeg, setAdjAllowNeg] = useState(false);

  // Stock Movement History Modal
  const [movementsOpen, setMovementsOpen] = useState(false);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [movementsTitle, setMovementsTitle] = useState('All Stock Movements');

  // Archive / Delete confirmation
  const [confirmAction, setConfirmAction] = useState<{
    type: 'archive' | 'restore' | 'delete';
    product: Product;
  } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({ stock_status: stockFilter });
      if (globalSearch.trim()) qs.set('search', globalSearch.trim());
      if (categoryFilter !== 'all') qs.set('category_id', categoryFilter);

      const prodPromise = apiRequest<{ products: Product[]; summary: typeof summary }>(
        `/api/products?${qs.toString()}`,
      );
      const catPromise = apiRequest<{ categories: Category[] }>('/api/products/categories');
      const supPromise = canManage
        ? apiRequest<{ suppliers: Supplier[] }>('/api/suppliers')
        : Promise.resolve({ suppliers: [] });

      const [prodRes, catRes, supRes] = await Promise.all([prodPromise, catPromise, supPromise]);
      setProducts(prodRes.products);
      setSummary(prodRes.summary);
      setCategories(catRes.categories);
      setSuppliers(supRes.suppliers);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load inventory');
    } finally {
      setLoading(false);
    }
  }, [stockFilter, categoryFilter, globalSearch, canManage]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openCreateModal = () => {
    setEditing(null);
    setSku('');
    setName('');
    setCategoryId(categories[0] ? String(categories[0].id) : '');
    setSupplierId('');
    setDescription('');
    setCostRupees('');
    setPriceRupees('');
    setStockQty('0');
    setMinThreshold('5');
    setImageData(null);
    setFormOpen(true);
  };

  const openEditModal = (p: Product) => {
    setEditing(p);
    setSku(p.sku);
    setName(p.name);
    setCategoryId(p.category_id ? String(p.category_id) : '');
    setSupplierId(p.supplier_id ? String(p.supplier_id) : '');
    setDescription(p.description ?? '');
    setCostRupees(paiseToRupeesInput(p.purchase_cost_paise));
    setPriceRupees(paiseToRupeesInput(p.selling_price_paise));
    setStockQty(String(p.stock_quantity));
    setMinThreshold(String(p.min_stock_threshold));
    setImageData(p.image_data);
    setFormOpen(true);
  };

  const handleImageFile = (file: File | undefined) => {
    if (!file) return;
    if (file.size > 240 * 1024) {
      setError('Product image must be 240 KB or smaller.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setImageData(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const payload = {
        sku: sku.trim(),
        name: name.trim(),
        category_id: categoryId ? Number(categoryId) : null,
        supplier_id: supplierId ? Number(supplierId) : null,
        description: description.trim() || null,
        purchase_cost_paise: rupeesInputToPaise(costRupees),
        selling_price_paise: rupeesInputToPaise(priceRupees),
        min_stock_threshold: Math.max(0, Number(minThreshold) || 0),
        image_data: imageData,
      };

      if (editing) {
        await apiRequest(`/api/products/${editing.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        await apiRequest('/api/products', {
          method: 'POST',
          body: JSON.stringify({
            ...payload,
            stock_quantity: Math.max(0, Number(stockQty) || 0),
          }),
        });
      }
      setFormOpen(false);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save product');
    } finally {
      setSaving(false);
    }
  };

  const handleAddCategory = async () => {
    if (!newCategoryName.trim()) return;
    setAddingCat(true);
    setError('');
    try {
      const res = await apiRequest<{ category: Category }>('/api/products/categories', {
        method: 'POST',
        body: JSON.stringify({ name: newCategoryName.trim() }),
      });
      setNewCategoryName('');
      setCategories((prev) => [...prev, { ...res.category, product_count: 0 }]);
      setCategoryId(String(res.category.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add category');
    } finally {
      setAddingCat(false);
    }
  };

  const handleRenameCategory = async (id: number) => {
    if (!catEditName.trim()) return;
    setAddingCat(true);
    setError('');
    try {
      await apiRequest(`/api/products/categories/${id}`, {
        method: 'PUT',
        body: JSON.stringify({ name: catEditName.trim() }),
      });
      setCatEditId(null);
      setCatEditName('');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to rename category');
    } finally {
      setAddingCat(false);
    }
  };

  const handleDeleteCategory = async (id: number) => {
    setAddingCat(true);
    setError('');
    try {
      await apiRequest(`/api/products/categories/${id}`, { method: 'DELETE' });
      if (categoryFilter === String(id)) setCategoryFilter('all');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete category');
    } finally {
      setAddingCat(false);
    }
  };

  const handleAdjustStock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustProduct) return;
    setSaving(true);
    setError('');
    try {
      await apiRequest(`/api/products/${adjustProduct.id}/adjust-stock`, {
        method: 'POST',
        body: JSON.stringify({
          direction: adjDirection,
          quantity: Number(adjQty),
          reason: adjReason.trim(),
          allow_negative: adjAllowNeg,
        }),
      });
      setAdjustProduct(null);
      setAdjReason('');
      setAdjAllowNeg(false);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Stock adjustment failed');
    } finally {
      setSaving(false);
    }
  };

  const openMovements = async (product?: Product) => {
    setMovementsTitle(product ? `Stock Movements — ${product.name}` : 'All Stock Movements');
    setMovementsOpen(true);
    try {
      const qs = product ? `?product_id=${product.id}` : '';
      const res = await apiRequest<{ movements: StockMovement[] }>(`/api/products/movements${qs}`);
      setMovements(res.movements);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load stock movements');
    }
  };

  const handleConfirmAction = async () => {
    if (!confirmAction) return;
    setSaving(true);
    setError('');
    try {
      if (confirmAction.type === 'delete') {
        await apiRequest(`/api/products/${confirmAction.product.id}`, { method: 'DELETE' });
      } else {
        await apiRequest(`/api/products/${confirmAction.product.id}/archive`, {
          method: 'POST',
          body: JSON.stringify({ archived: confirmAction.type === 'archive' }),
        });
      }
      setConfirmAction(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Operation failed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Inventory Management</h1>
          <p className="text-sm text-slate-500">
            Track SKUs, stock thresholds, valuations, and stock movements
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canManage && (
            <>
              <button
                type="button"
                onClick={() => setCatManagerOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                <Tag className="h-4 w-4" />
                Categories
              </button>
              <button
                type="button"
                onClick={() => void openMovements()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                <History className="h-4 w-4" />
                Movement History
              </button>
              <button
                type="button"
                onClick={openCreateModal}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
              >
                <Plus className="h-4 w-4" />
                Add Product
              </button>
            </>
          )}
        </div>
      </div>

      {summary && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500">Active Products</p>
            <p className="mt-1 text-xl font-bold text-slate-900">{summary.total_products}</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500">Low Stock Alerts</p>
            <p className="mt-1 text-xl font-bold text-amber-600">{summary.low_stock_count}</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500">Out of Stock</p>
            <p className="mt-1 text-xl font-bold text-rose-600">{summary.out_of_stock_count}</p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500">
              {canManage ? 'Inventory Cost Value' : 'Retail Stock Value'}
            </p>
            <p className="mt-1 text-xl font-bold text-emerald-700">
              {canManage
                ? formatInr(summary.inventory_cost_value_paise)
                : formatInr(summary.inventory_retail_value_paise)}
            </p>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white p-3.5">
        <select
          value={stockFilter}
          onChange={(e) => setStockFilter(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700"
        >
          <option value="active">All Active Products</option>
          <option value="in_stock">Healthy Stock</option>
          <option value="low_stock">Low Stock Alerts</option>
          <option value="out_of_stock">Out of Stock</option>
          {canManage && <option value="archived">Archived Products</option>}
        </select>

        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700"
        >
          <option value="all">All Categories</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      {loading ? (
        <LoadingSkeleton rows={6} />
      ) : products.length === 0 ? (
        <EmptyState
          title="No products match your filter"
          description="Add your first product or adjust your search and stock status filters."
          action={
            canManage ? (
              <button
                type="button"
                onClick={openCreateModal}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white"
              >
                Add Product
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wider text-slate-500">
                  <th className="px-4 py-3">Product / SKU</th>
                  <th className="px-4 py-3">Category</th>
                  {canManage && <th className="px-4 py-3 text-right">Cost</th>}
                  <th className="px-4 py-3 text-right">Selling Price</th>
                  <th className="px-4 py-3 text-right">Stock</th>
                  <th className="px-4 py-3">Status</th>
                  {canManage && <th className="px-4 py-3 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {products.map((p) => {
                  const isOut = p.stock_quantity <= 0;
                  const isLow = p.stock_quantity > 0 && p.stock_quantity <= p.min_stock_threshold;
                  return (
                    <tr key={p.id} className="hover:bg-slate-50/80">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          {p.image_data ? (
                            <img
                              src={p.image_data}
                              alt={p.name}
                              className="h-9 w-9 rounded-lg border border-slate-200 object-cover"
                            />
                          ) : (
                            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100 text-xs font-bold text-slate-400">
                              {p.name.slice(0, 2).toUpperCase()}
                            </div>
                          )}
                          <div>
                            <p className="font-semibold text-slate-900">{p.name}</p>
                            <p className="text-xs text-slate-500">{p.sku}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        <p>{p.category_name || '—'}</p>
                        {p.supplier_name && (
                          <p className="text-[11px] text-slate-400">{p.supplier_name}</p>
                        )}
                      </td>
                      {canManage && (
                        <td className="px-4 py-3 text-right text-slate-600">
                          {formatInr(p.purchase_cost_paise)}
                        </td>
                      )}
                      <td className="px-4 py-3 text-right font-medium text-slate-900">
                        {formatInr(p.selling_price_paise)}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold text-slate-900">
                        {p.stock_quantity}
                        <span className="ml-1 text-xs font-normal text-slate-400">
                          (min {p.min_stock_threshold})
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {p.is_archived === 1 ? (
                          <StatusBadge label="Archived" variant="neutral" />
                        ) : isOut ? (
                          <StatusBadge label="Out of Stock" variant="danger" />
                        ) : isLow ? (
                          <StatusBadge label="Low Stock" variant="warning" />
                        ) : (
                          <StatusBadge label="In Stock" variant="success" />
                        )}
                      </td>
                      {canManage && (
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1">
                            {p.is_archived === 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  setAdjustProduct(p);
                                  setAdjDirection('in');
                                  setAdjQty('1');
                                  setAdjReason('');
                                }}
                                title="Adjust Stock"
                                className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
                              >
                                <ArrowDownUp className="h-4 w-4" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void openMovements(p)}
                              title="Stock History"
                              className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
                            >
                              <History className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditModal(p)}
                              title="Edit Product"
                              className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
                            >
                              <Edit3 className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmAction({
                                  type: p.is_archived === 1 ? 'restore' : 'archive',
                                  product: p,
                                })
                              }
                              title={p.is_archived === 1 ? 'Restore Product' : 'Archive Product'}
                              className="rounded-lg p-1.5 text-amber-600 hover:bg-amber-50"
                            >
                              {p.is_archived === 1 ? (
                                <RotateCcw className="h-4 w-4" />
                              ) : (
                                <Archive className="h-4 w-4" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmAction({ type: 'delete', product: p })}
                              title="Delete Unused Product"
                              className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create / Edit Product Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? `Edit ${editing.name}` : 'Add New Product'}
      >
        <form onSubmit={handleSaveProduct} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700">SKU *</label>
              <input
                type="text"
                required
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                placeholder="SKU-001"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Product Name *</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Wireless Barcode Scanner"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700">Category</label>
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="">Uncategorized</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <div className="mt-1.5 flex gap-1.5">
                <input
                  type="text"
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                  placeholder="Quick add category..."
                  className="flex-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs"
                />
                <button
                  type="button"
                  disabled={addingCat}
                  onClick={() => void handleAddCategory()}
                  className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-200"
                >
                  Add
                </button>
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">Supplier</label>
              <select
                value={supplierId}
                onChange={(e) => setSupplierId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              >
                <option value="">No default supplier</option>
                {suppliers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Purchase Cost (INR) *
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={costRupees}
                onChange={(e) => setCostRupees(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Selling Price (INR) *
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={priceRupees}
                onChange={(e) => setPriceRupees(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            {!editing && (
              <div>
                <label className="block text-xs font-semibold text-slate-700">Opening Stock</label>
                <input
                  type="number"
                  min="0"
                  required
                  value={stockQty}
                  onChange={(e) => setStockQty(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-slate-700">Min Threshold</label>
              <input
                type="number"
                min="0"
                required
                value={minThreshold}
                onChange={(e) => setMinThreshold(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700">Description</label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700">
              Product Image (Optional PNG/JPEG/WebP, max 240 KB)
            </label>
            <div className="mt-1 flex items-center gap-3">
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => handleImageFile(e.target.files?.[0])}
                className="text-xs text-slate-600"
              />
              {imageData && (
                <button
                  type="button"
                  onClick={() => setImageData(null)}
                  className="text-xs text-rose-600 hover:underline"
                >
                  Remove image
                </button>
              )}
            </div>
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {saving ? 'Saving...' : editing ? 'Save Changes' : 'Create Product'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Stock Adjustment Modal */}
      <Modal
        open={adjustProduct !== null}
        onClose={() => setAdjustProduct(null)}
        title={adjustProduct ? `Adjust Stock — ${adjustProduct.name}` : 'Adjust Stock'}
        subtitle={
          adjustProduct ? `Current Stock: ${adjustProduct.stock_quantity}` : undefined
        }
        maxWidth="max-w-md"
      >
        <form onSubmit={handleAdjustStock} className="space-y-4">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setAdjDirection('in')}
              className={`rounded-lg border py-2 text-sm font-medium ${
                adjDirection === 'in'
                  ? 'border-emerald-600 bg-emerald-50 text-emerald-700'
                  : 'border-slate-200 text-slate-600'
              }`}
            >
              Stock In (+)
            </button>
            <button
              type="button"
              onClick={() => setAdjDirection('out')}
              className={`rounded-lg border py-2 text-sm font-medium ${
                adjDirection === 'out'
                  ? 'border-rose-600 bg-rose-50 text-rose-700'
                  : 'border-slate-200 text-slate-600'
              }`}
            >
              Stock Out (-)
            </button>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700">Quantity *</label>
            <input
              type="number"
              min="1"
              required
              value={adjQty}
              onChange={(e) => setAdjQty(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700">Reason *</label>
            <input
              type="text"
              required
              value={adjReason}
              onChange={(e) => setAdjReason(e.target.value)}
              placeholder="e.g., Damaged in storage / Physical audit correction"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          {user?.role === 'owner' && adjDirection === 'out' && (
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={adjAllowNeg}
                onChange={(e) => setAdjAllowNeg(e.target.checked)}
              />
              Allow negative stock (Owner override)
            </label>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setAdjustProduct(null)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white"
            >
              {saving ? 'Applying...' : 'Apply Adjustment'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Movement History Modal */}
      <Modal
        open={movementsOpen}
        onClose={() => setMovementsOpen(false)}
        title={movementsTitle}
        maxWidth="max-w-4xl"
      >
        {movements.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">No stock movements recorded.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2">Product</th>
                  <th className="px-3 py-2">Type</th>
                  <th className="px-3 py-2 text-right">Delta</th>
                  <th className="px-3 py-2 text-right">Before → After</th>
                  <th className="px-3 py-2">Reason</th>
                  <th className="px-3 py-2">By</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {movements.map((m) => (
                  <tr key={m.id}>
                    <td className="px-3 py-2 whitespace-nowrap text-slate-500">
                      {formatDateTime(m.created_at)}
                    </td>
                    <td className="px-3 py-2 font-medium text-slate-900">
                      {m.product_name} <span className="text-slate-400">({m.sku})</span>
                    </td>
                    <td className="px-3 py-2 uppercase">{m.movement_type.replace('_', ' ')}</td>
                    <td
                      className={`px-3 py-2 text-right font-semibold ${
                        m.quantity_delta >= 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {m.quantity_delta >= 0 ? `+${m.quantity_delta}` : m.quantity_delta}
                    </td>
                    <td className="px-3 py-2 text-right text-slate-600">
                      {m.quantity_before} → {m.quantity_after}
                    </td>
                    <td className="px-3 py-2 text-slate-600">{m.reason || '—'}</td>
                    <td className="px-3 py-2 text-slate-600">{m.user_display_name}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Modal>

      {/* Manage Custom Categories Modal */}
      <Modal
        open={catManagerOpen}
        onClose={() => {
          setCatManagerOpen(false);
          setCatEditId(null);
        }}
        title="Custom Product Categories"
        subtitle="Add, rename, or remove inventory categories"
        maxWidth="max-w-lg"
      >
        <div className="space-y-4">
          <div className="flex gap-2">
            <input
              type="text"
              value={newCategoryName}
              onChange={(e) => setNewCategoryName(e.target.value)}
              placeholder="New category name..."
              className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <button
              type="button"
              disabled={addingCat || !newCategoryName.trim()}
              onClick={() => void handleAddCategory()}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              Add
            </button>
          </div>

          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
            {categories.length === 0 ? (
              <p className="p-4 text-center text-xs text-slate-500">No categories yet.</p>
            ) : (
              categories.map((c) => (
                <div key={c.id} className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                  {catEditId === c.id ? (
                    <div className="flex flex-1 gap-2">
                      <input
                        type="text"
                        value={catEditName}
                        onChange={(e) => setCatEditName(e.target.value)}
                        className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1 text-sm"
                      />
                      <button
                        type="button"
                        disabled={addingCat}
                        onClick={() => void handleRenameCategory(c.id)}
                        className="rounded-lg bg-emerald-600 px-3 py-1 text-xs font-medium text-white"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setCatEditId(null)}
                        className="rounded-lg border border-slate-300 px-2.5 py-1 text-xs"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <>
                      <div>
                        <p className="text-sm font-medium text-slate-900">{c.name}</p>
                        <p className="text-[11px] text-slate-400">
                          {c.product_count ?? 0} active product(s)
                        </p>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setCatEditId(c.id);
                            setCatEditName(c.name);
                          }}
                          title="Rename category"
                          className="rounded-lg p-1.5 text-slate-600 hover:bg-slate-100"
                        >
                          <Edit3 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          disabled={addingCat}
                          onClick={() => void handleDeleteCategory(c.id)}
                          title="Delete category"
                          className="rounded-lg p-1.5 text-rose-600 hover:bg-rose-50"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={confirmAction !== null}
        onClose={() => setConfirmAction(null)}
        onConfirm={() => void handleConfirmAction()}
        title={
          confirmAction?.type === 'delete'
            ? `Delete "${confirmAction.product.name}"?`
            : confirmAction?.type === 'archive'
              ? `Archive "${confirmAction?.product.name}"?`
              : `Restore "${confirmAction?.product.name}"?`
        }
        description={
          confirmAction?.type === 'delete'
            ? 'Permanent deletion only succeeds if the product has no sales or purchase history.'
            : confirmAction?.type === 'archive'
              ? 'Archived products are hidden from sales and active inventory while preserving historical records.'
              : 'Restoring makes this product available for sale again.'
        }
        confirmLabel={
          confirmAction?.type === 'delete'
            ? 'Delete'
            : confirmAction?.type === 'archive'
              ? 'Archive'
              : 'Restore'
        }
        danger={confirmAction?.type === 'delete'}
        loading={saving}
      />
    </div>
  );
}
