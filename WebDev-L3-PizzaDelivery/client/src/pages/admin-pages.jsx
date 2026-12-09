import { useEffect, useRef, useState } from 'react'
import { apiBaseUrl, apiRequest, getAuthorizationHeaders } from '../services/api.js'
import { uploadPresigned } from '@vercel/blob/client'
import { EmptyState, Loading, Notice, PageHeading, Price } from '../components/components.jsx'
import { PizzaImage } from '../components/pizza-image.jsx'
import { isValidPizzaImage } from '../utils/pizza-image-validation.js'
import { createPizzaImagePath, inspectPizzaImageFile } from '../utils/pizza-image-file.js'

const emptyPizza = { name: '', description: '', basePrice: '', image: '', isAvailable: true }
const emptyTopping = { name: '', category: 'vegetable', description: '', price: '0', stock: '0', lowStockThreshold: '20', isAvailable: true }

export function AdminPizzasPage() {
  const [pizzas, setPizzas] = useState([]); const [loading, setLoading] = useState(true); const [error, setError] = useState(''); const [refresh, setRefresh] = useState(0)
  const [creating, setCreating] = useState(false); const [editing, setEditing] = useState(null); const [success, setSuccess] = useState('')
  useEffect(() => { let live = true; apiRequest('/pizzas?sort=name_asc&page=1&limit=100').then((payload) => { if (live) { setPizzas(payload.data || []); setError('') } }).catch((cause) => { if (live) setError(cause.message) }).finally(() => { if (live) setLoading(false) }); return () => { live = false } }, [refresh])
  const deletePizza = async (pizza) => { if (!window.confirm(`Permanently delete ${pizza.name}? This action cannot be undone.`)) return; setError(''); setSuccess(''); try { const payload = await apiRequest(`/pizzas/${encodeURIComponent(pizza._id)}`, { method: 'DELETE' }); setSuccess(payload.message || 'Pizza deleted.'); setRefresh((n) => n + 1) } catch (cause) { setError(cause.message) } }
  const savePizza = async (event) => { event.preventDefault(); const form = new FormData(event.currentTarget); const values = Object.fromEntries(form.entries()); const payload = { name: values.name.trim(), description: values.description.trim(), basePrice: Number(values.basePrice), image: values.image.trim(), isAvailable: values.isAvailable === 'on' }; if (payload.name.length < 3 || payload.name.length > 50) { setError('Pizza name must be between 3 and 50 characters.'); return } if (payload.description.length < 10 || payload.description.length > 300) { setError('Description must be between 10 and 300 characters.'); return } if (!Number.isFinite(payload.basePrice) || payload.basePrice <= 0 || !isValidPizzaImage(payload.image)) { setError('Enter a positive base price and an HTTP(S) image URL or local /images/pizzas path.'); return } setError(''); setSuccess(''); try { const result = await apiRequest(editing ? `/pizzas/${encodeURIComponent(editing._id)}` : '/pizzas', { method: editing ? 'PATCH' : 'POST', body: payload }); setSuccess(result.message || (editing ? 'Pizza updated.' : 'Pizza created.')); setEditing(null); setCreating(false); setRefresh((n) => n + 1) } catch (cause) { setError(cause.message) } }
  return <><PageHeading eyebrow="RESTAURANT TOOLS · ADMIN" title="Manage pizzas." copy="Create, update or remove items from the customer menu." action={<button className="primary-action" onClick={() => { setCreating(true); setEditing(null); setError('') }}>+ Add a pizza</button>} />{error && <Notice tone="error">{error}</Notice>}{success && <Notice tone="success">{success}</Notice>}{(creating || editing) && <PizzaForm key={editing?._id || 'new-pizza'} pizza={editing || emptyPizza} editing={Boolean(editing)} onSubmit={savePizza} onCancel={() => { setCreating(false); setEditing(null) }} />}{loading ? <Loading label="Loading menu items…" /> : pizzas.length ? <div className="admin-product-grid">{pizzas.map((pizza) => <article className="admin-product-card" key={pizza._id}><PizzaImage className="admin-product-image" src={pizza.image} alt={`${pizza.name} pizza`} /><div className="admin-product-content"><span className={`availability-label ${pizza.isAvailable ? 'available' : 'unavailable'}`}>{pizza.isAvailable ? 'AVAILABLE' : 'UNAVAILABLE'}</span><h2>{pizza.name}</h2><p>{pizza.description}</p><div className="admin-product-bottom"><b><Price value={pizza.basePrice} /> <small>BASE</small></b><div><button onClick={() => { setEditing(pizza); setCreating(false); setError('') }}>Edit</button><button className="danger-text" onClick={() => deletePizza(pizza)}>Delete</button></div></div></div></article>)}</div> : !error ? <EmptyState title="No menu items yet." copy="Add a pizza to make it available in the catalog." /> : null}</>
}

function PizzaForm({ pizza, editing, onSubmit, onCancel }) {
  const [image, setImage] = useState(pizza.image || '')
  const [preview, setPreview] = useState(pizza.image || '')
  const [previewUrl, setPreviewUrl] = useState('')
  const [uploading, setUploading] = useState(false)
  const [progress, setProgress] = useState(0)
  const [uploadError, setUploadError] = useState('')
  const [selectedFile, setSelectedFile] = useState(false)
  const uploadRef = useRef(null)
  const previewUrlRef = useRef('')

  useEffect(() => () => {
    uploadRef.current?.abort()
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current)
  }, [])

  const chooseImage = async (event) => {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file) return
    uploadRef.current?.abort()
    if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current)
    const localPreview = URL.createObjectURL(file)
    previewUrlRef.current = localPreview
    setPreviewUrl(localPreview)
    setPreview(localPreview)
    setSelectedFile(true)
    setUploadError('')
    setProgress(0)
    setUploading(true)

    const controller = new AbortController()
    uploadRef.current = controller
    try {
      const detected = await inspectPizzaImageFile(file)
      const pathname = createPizzaImagePath(detected.extension)
      const blob = await uploadPresigned(pathname, file, {
        access: 'public',
        contentType: detected.contentType,
        handleUploadUrl: `${apiBaseUrl}/pizzas/images/upload`,
        headers: await getAuthorizationHeaders(),
        abortSignal: controller.signal,
        onUploadProgress: ({ percentage }) => setProgress(Math.round(percentage)),
      })
      if (controller.signal.aborted) return
      setImage(blob.url)
      setPreview(blob.url)
      setPreviewUrl('')
      URL.revokeObjectURL(localPreview)
      previewUrlRef.current = ''
      setSelectedFile(false)
    } catch (cause) {
      if (!controller.signal.aborted) {
        setUploadError(cause.message || 'Image upload failed. Choose the image again and retry.')
      }
    } finally {
      if (!controller.signal.aborted) setUploading(false)
    }
  }

  const submit = (event) => {
    if (uploading || (selectedFile && uploadError) || !image) {
      event.preventDefault()
      if (!uploading && !image) setUploadError('Choose and upload a pizza image before saving.')
      return
    }
    onSubmit(event)
  }

  return <form className="admin-edit-form" onSubmit={submit}>
    <div className="form-heading"><div><span className="eyebrow">{editing ? 'EDIT MENU ITEM' : 'NEW MENU ITEM'}</span><h2>{editing ? pizza.name : 'Add a pizza'}</h2></div><button type="button" className="quiet-button" onClick={onCancel}>Close</button></div>
    <div className="form-grid">
      <label>Pizza name<input name="name" required minLength="3" maxLength="50" defaultValue={pizza.name} /></label>
      <label>Base price (EGP)<input name="basePrice" type="number" min="0.01" step="0.01" required defaultValue={pizza.basePrice} /></label>
      <label className="full-span">Description<textarea name="description" minLength="10" maxLength="300" required defaultValue={pizza.description} /></label>
      <div className="pizza-image-upload full-span">
        <label>Pizza image<input type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" onChange={chooseImage} /></label>
        <input type="hidden" name="image" value={image} />
        {preview && <div className="pizza-upload-preview">{previewUrl ? <img src={previewUrl} alt="Selected pizza preview" /> : <PizzaImage src={preview} alt={`${pizza.name || 'Pizza'} preview`} />}</div>}
        {uploading && <div className="pizza-upload-progress" role="status">Uploading image… {progress}%<progress value={progress} max="100" /></div>}
        {uploadError && <p className="pizza-upload-error" role="alert">{uploadError}</p>}
      </div>
      <label className="checkbox-line"><input type="checkbox" name="isAvailable" defaultChecked={pizza.isAvailable} /> Available in catalog</label>
    </div>
    <div className="form-actions"><button type="button" className="quiet-button" onClick={onCancel}>Cancel</button><button className="primary-action" disabled={uploading || (selectedFile && Boolean(uploadError)) || !image}>{uploading ? 'Uploading image…' : editing ? 'Save changes' : 'Create pizza'} ↗</button></div>
  </form>
}

export function AdminInventoryPage() {
  const [filters, setFilters] = useState({ category: '', lowStock: false, page: 1 }); const [items, setItems] = useState([]); const [pagination, setPagination] = useState(null); const [loading, setLoading] = useState(true); const [error, setError] = useState(''); const [refresh, setRefresh] = useState(0)
  const [creating, setCreating] = useState(false); const [editing, setEditing] = useState(null); const [adjusting, setAdjusting] = useState(null); const [success, setSuccess] = useState('')
  useEffect(() => { let live = true; const query = new URLSearchParams({ page: String(filters.page), limit: '50' }); if (filters.category) query.set('category', filters.category); if (filters.lowStock) query.set('lowStock', 'true'); apiRequest(`/toppings?${query}`).then((payload) => { if (live) { setItems(payload.data?.toppings || []); setPagination(payload.pagination); setError('') } }).catch((cause) => { if (live) { setItems([]); setError(cause.message) } }).finally(() => { if (live) setLoading(false) }); return () => { live = false } }, [filters, refresh])
  const saveTopping = async (event) => { event.preventDefault(); const values = Object.fromEntries(new FormData(event.currentTarget).entries()); const payload = { name: values.name.trim(), category: values.category, description: values.description.trim(), price: Number(values.price), lowStockThreshold: Number(values.lowStockThreshold), isAvailable: values.isAvailable === 'on' }; if (!editing) { payload.stock = Number(values.stock) } if (!payload.name || !Number.isFinite(payload.price) || payload.price < 0 || !Number.isInteger(payload.lowStockThreshold) || payload.lowStockThreshold < 0 || (!editing && (!Number.isInteger(payload.stock) || payload.stock < 0))) { setError('Check the price, stock and non-negative integer threshold.'); return } setError(''); setSuccess(''); try { const result = await apiRequest(editing ? `/toppings/${encodeURIComponent(editing._id)}` : '/toppings', { method: editing ? 'PATCH' : 'POST', body: payload }); setSuccess(result.message || (editing ? 'Ingredient updated.' : 'Ingredient created.')); setEditing(null); setCreating(false); setRefresh((n) => n + 1) } catch (cause) { setError(cause.message) } }
  const adjustStock = async (event) => { event.preventDefault(); const stock = Number(new FormData(event.currentTarget).get('stock')); if (!Number.isInteger(stock) || stock < 0) { setError('Stock must be a non-negative whole number.'); return } setError(''); try { const result = await apiRequest(`/toppings/${encodeURIComponent(adjusting._id)}/stock`, { method: 'PATCH', body: { stock } }); setSuccess(result.message || 'Stock updated.'); setAdjusting(null); setRefresh((n) => n + 1) } catch (cause) { setError(cause.message) } }
  const deactivate = async (item) => { if (!window.confirm(`Deactivate ${item.name}? It will no longer be offered in the builder.`)) return; setError(''); try { const result = await apiRequest(`/toppings/${encodeURIComponent(item._id)}`, { method: 'DELETE' }); setSuccess(result.message || 'Ingredient deactivated.'); setRefresh((n) => n + 1) } catch (cause) { setError(cause.message) } }
  const deleteTopping = async (item) => { if (!window.confirm('Are you sure you want to permanently delete this ingredient? This action cannot be undone.')) return; setError(''); setSuccess(''); try { const result = await apiRequest(`/toppings/${encodeURIComponent(item._id)}/permanent`, { method: 'DELETE' }); setEditing(null); setSuccess(result.message || 'Ingredient permanently deleted.'); if (items.length === 1 && filters.page > 1) setFilters((current) => ({ ...current, page: current.page - 1 })); setRefresh((n) => n + 1) } catch (cause) { setError(cause.message) } }
  return <><PageHeading eyebrow="RESTAURANT TOOLS · ADMIN" title="Inventory." copy="Available stock and low-stock thresholds from the ingredient catalog." action={<button className="primary-action" onClick={() => { setCreating(true); setEditing(null); setError('') }}>+ Add ingredient</button>} />{error && <Notice tone="error">{error}</Notice>}{success && <Notice tone="success">{success}</Notice>}<div className="inventory-toolbar"><label>Category<select value={filters.category} onChange={(event) => setFilters({ ...filters, category: event.target.value, page: 1 })}><option value="">All categories</option>{['base', 'sauce', 'cheese', 'vegetable'].map((x) => <option key={x}>{x}</option>)}</select></label><label className="checkbox-line"><input type="checkbox" checked={filters.lowStock} onChange={(event) => setFilters({ ...filters, lowStock: event.target.checked, page: 1 })} /> At or below low-stock threshold</label><button className="quiet-button" onClick={() => { setFilters({ category: '', lowStock: false, page: 1 }); setRefresh((n) => n + 1) }}>Refresh</button><span className="result-count">{pagination?.total ?? items.length} INGREDIENTS</span></div>{(creating || editing) && <ToppingForm key={editing?._id || 'new-topping'} topping={editing || emptyTopping} editing={Boolean(editing)} onSubmit={saveTopping} onCancel={() => { setCreating(false); setEditing(null) }} onDelete={() => deleteTopping(editing)} />}{adjusting && <form className="stock-adjust-form" onSubmit={adjustStock}><b>Adjust stock · {adjusting.name}</b><label>New stock count<input name="stock" type="number" min="0" step="1" required defaultValue={adjusting.stock} /></label><button className="primary-action">Save stock</button><button type="button" className="quiet-button" onClick={() => setAdjusting(null)}>Cancel</button></form>}{loading ? <Loading label="Loading ingredient stock…" /> : error && !items.length ? null : items.length ? <div className="table-scroll"><table className="data-table inventory-data-table"><thead><tr><th>Ingredient</th><th>Category</th><th>Price</th><th>Stock</th><th>Low-stock threshold</th><th>Availability</th><th>Actions</th></tr></thead><tbody>{items.map((item) => <tr key={item._id}><td><b>{item.name}</b>{item.description && <small>{item.description}</small>}</td><td className="capitalize">{item.category}</td><td><Price value={item.price} /></td><td><strong className={item.stock <= item.lowStockThreshold ? 'low-stock-value' : ''}>{item.stock}</strong></td><td>{item.lowStockThreshold}</td><td><span className={`availability-label ${item.isAvailable ? 'available' : 'unavailable'}`}>{item.isAvailable ? 'Available' : 'Inactive'}</span></td><td><div className="table-actions"><button onClick={() => setAdjusting(item)}>Stock</button><button onClick={() => { setEditing(item); setCreating(false) }}>Edit</button>{item.isAvailable && <button className="danger-text" onClick={() => deactivate(item)}>Deactivate</button>}</div></td></tr>)}</tbody></table></div> : <EmptyState title="No ingredients found." copy="Try changing the category or low-stock filter." />}{pagination?.totalPages > 1 && <div className="pagination"><span>Page {pagination.page} of {pagination.totalPages}</span><div><button disabled={pagination.page <= 1} onClick={() => setFilters({ ...filters, page: filters.page - 1 })}>← Previous</button><button disabled={pagination.page >= pagination.totalPages} onClick={() => setFilters({ ...filters, page: filters.page + 1 })}>Next →</button></div></div>}<Notice>Stock reservations, restorations, expiry and alert emails are handled by the backend. This page only requests explicit admin stock updates.</Notice></>
}

function ToppingForm({ topping, editing, onSubmit, onCancel, onDelete }) { return <form className="admin-edit-form" onSubmit={onSubmit}><div className="form-heading"><div><span className="eyebrow">{editing ? 'EDIT INGREDIENT' : 'NEW INGREDIENT'}</span><h2>{editing ? topping.name : 'Add ingredient'}</h2></div><button type="button" className="quiet-button" onClick={onCancel}>Close</button></div><div className="form-grid"><label>Name<input name="name" required minLength="2" maxLength="50" defaultValue={topping.name} /></label><label>Category<select name="category" defaultValue={topping.category}>{['base', 'sauce', 'cheese', 'vegetable'].map((x) => <option key={x}>{x}</option>)}</select></label><label>Description<input name="description" maxLength="200" defaultValue={topping.description} /></label><label>Price (EGP)<input name="price" type="number" min="0" step="0.01" required defaultValue={topping.price} /></label>{!editing && <label>Initial stock<input name="stock" type="number" min="0" step="1" required defaultValue={topping.stock} /></label>}<label>Low-stock threshold<input name="lowStockThreshold" type="number" min="0" step="1" required defaultValue={topping.lowStockThreshold} /></label><label className="checkbox-line"><input type="checkbox" name="isAvailable" defaultChecked={topping.isAvailable} /> Available in builder</label></div><div className="form-actions"><button type="button" className="quiet-button" onClick={onCancel}>Cancel</button><button className="primary-action">{editing ? 'Save ingredient' : 'Create ingredient'} ↗</button></div>{editing && <div className="ingredient-delete-actions"><button type="button" className="danger-action" onClick={onDelete}>Delete Ingredient</button></div>}<small className="small-muted">Existing stock is changed from the separate Stock action.</small></form> }
