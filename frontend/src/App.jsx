import { useEffect, useMemo, useState } from 'react'

const API_URL = (import.meta.env.VITE_API_URL || 'https://nutriai-2-fpqb.onrender.com').replace(/\/$/, '')

// Display fallback keeps meal prices visible even if an older API response omits price.
const PRICE_BY_MEAL_ID = { 1: 549, 2: 500, 3: 599, 4: 649, 5: 699, 6: 529, 7: 579, 8: 619 }
const getMealPrice = meal => Number(meal?.price ?? PRICE_BY_MEAL_ID[meal?.id] ?? 0)

function App() {
  const [token, setToken] = useState(() => localStorage.getItem('nutriai_token') || '')
  const [user, setUser] = useState(null)
  const [authMode, setAuthMode] = useState(() => new URLSearchParams(window.location.search).has('reset_token') ? 'reset' : 'login')
  const [resetToken] = useState(() => new URLSearchParams(window.location.search).get('reset_token') || '')
  const [authName, setAuthName] = useState('')
  const [authEmail, setAuthEmail] = useState('')
  const [authPassword, setAuthPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [authError, setAuthError] = useState('')
  const [authLoading, setAuthLoading] = useState(false)
  const [goal, setGoal] = useState('muscle_gain')
  const [diet, setDiet] = useState('vegetarian')
  const [mealType, setMealType] = useState('any')
  const [cuisine, setCuisine] = useState('any')
  const [allergies, setAllergies] = useState('')
  const [dislikes, setDislikes] = useState('')
  const [maxPrice, setMaxPrice] = useState(700)
  const [profileMessage, setProfileMessage] = useState('')
  const [recommendations, setRecommendations] = useState([])
  const [logs, setLogs] = useState([])
  const [cart, setCart] = useState(() => { try { return JSON.parse(localStorage.getItem('nutriai_cart') || '[]') } catch { return [] } })
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [apiStatus, setApiStatus] = useState('Checking API…')

  const totals = useMemo(() => logs.reduce(
    (sum, log) => ({ calories: sum.calories + log.calories, protein: sum.protein + log.protein }),
    { calories: 0, protein: 0 }
  ), [logs])

  const authHeaders = () => ({ Authorization: `Bearer ${token}` })

  useEffect(() => { localStorage.setItem('nutriai_cart', JSON.stringify(cart)) }, [cart])

  function addToCart(meal) {
    setCart(current => {
      const existing = current.find(item => item.id === meal.id)
      const pricedMeal = { ...meal, price: getMealPrice(meal) }
      return existing ? current.map(item => item.id === meal.id ? { ...item, price: getMealPrice(item), quantity: item.quantity + 1 } : item) : [...current, { ...pricedMeal, quantity: 1 }]
    })
    setMessage(`${meal.name} added to your cart.`)
  }

  function changeCartQuantity(mealId, amount) {
    setCart(current => current.map(item => item.id === mealId ? { ...item, quantity: item.quantity + amount } : item).filter(item => item.quantity > 0))
  }

  function removeFromCart(mealId) { setCart(current => current.filter(item => item.id !== mealId)) }

  async function submitAuth(event) {
    event.preventDefault(); setAuthLoading(true); setAuthError('')
    try {
      const endpoint = authMode === 'reset' ? 'reset-password' : authMode === 'forgot' ? 'forgot-password' : authMode
      const payload = authMode === 'reset' ? { token: resetToken, new_password: newPassword } : authMode === 'forgot' ? { email: authEmail } : authMode === 'register' ? { name: authName, email: authEmail, password: authPassword } : { email: authEmail, password: authPassword }
      const response = await fetch(`${API_URL}/api/auth/${endpoint}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      const data = await response.json(); if (!response.ok) throw new Error(data.detail || 'Authentication failed')
      if (authMode === 'forgot' || authMode === 'reset') { setAuthError(data.message || 'Check your email for next steps.'); setAuthMode('login'); setAuthPassword(''); setNewPassword(''); return }
      localStorage.setItem('nutriai_token', data.access_token); setToken(data.access_token); setUser(data.user)
    } catch (error) { setAuthError(error.message) } finally { setAuthLoading(false) }
  }

  function logout() { localStorage.removeItem('nutriai_token'); setToken(''); setUser(null); setLogs([]); setRecommendations([]) }

  async function checkApi() {
    try {
      const response = await fetch(`${API_URL}/api/health`)
      if (!response.ok) throw new Error('API returned an error')
      setApiStatus('Connected')
    } catch {
      setApiStatus('Backend not connected')
    }
  }

  async function loadLogs() {
    if (!token) return
    try {
      const response = await fetch(`${API_URL}/api/food-logs`, { headers: authHeaders() })
      if (!response.ok) throw new Error('Could not load food logs')
      setLogs(await response.json())
    } catch {
      setMessage('Could not load food logs. Check that the backend is running.')
    }
  }

  useEffect(() => {
    checkApi()
    if (token) fetch(`${API_URL}/api/auth/me`, { headers: { Authorization: `Bearer ${token}` } }).then(r => { if (!r.ok) throw new Error('Session expired'); return r.json() }).then(setUser).catch(() => { localStorage.removeItem('nutriai_token'); setToken('') })
  }, [])

  useEffect(() => {
    if (!user) return
    loadLogs()
    fetch(API_URL + '/api/profile', { headers: authHeaders() })
      .then(r => { if (!r.ok) throw new Error('Could not load profile'); return r.json() })
      .then(p => {
        setGoal(p.goal || 'maintenance'); setDiet(p.diet || 'vegetarian')
        setCuisine(p.cuisine || 'any'); setAllergies((p.allergies || []).join(', '))
        setDislikes((p.dislikes || []).join(', ')); setMaxPrice(p.max_price || 700)
      }).catch(() => setProfileMessage('Could not load saved preferences.'))
  }, [user])

  async function saveProfile(event) {
    event.preventDefault()
    setProfileMessage('Saving preferences…')
    const split = value => value.split(',').map(x => x.trim()).filter(Boolean)
    try {
      const response = await fetch(API_URL + '/api/profile', { method: 'PUT', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify({ goal, diet, cuisine, allergies: split(allergies), dislikes: split(dislikes), max_price: Number(maxPrice) }) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.detail || 'Could not save preferences')
      setProfileMessage('Preferences saved to your account.')
    } catch (error) { setProfileMessage(error.message) }
  }

  async function sendFeedback(mealId, rating) {
    try {
      const response = await fetch(API_URL + '/api/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders() }, body: JSON.stringify({ meal_id: mealId, rating }) })
      const data = await response.json()
      if (!response.ok) throw new Error(data.detail || 'Could not save feedback')
      setMessage(rating === 1 ? 'Thanks! We will rank similar meals higher.' : 'Feedback saved. We will rank this meal lower.')
    } catch (error) { setMessage(error.message) }
  }

  async function getRecommendations(event) {
    event.preventDefault()
    setLoading(true)
    setMessage('')
    try {
      const response = await fetch(`${API_URL}/api/recommendations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ goal, diet, preferred_meal: mealType, cuisine, allergies: allergies.split(',').map(x => x.trim()).filter(Boolean), dislikes: dislikes.split(',').map(x => x.trim()).filter(Boolean), max_price: Number(maxPrice) })
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.detail || 'Recommendation request failed')
      setRecommendations(data.recommendations)
      setMessage(data.note)
    } catch (error) {
      setMessage(`${error.message}. Is the backend running?`)
    } finally {
      setLoading(false)
    }
  }

  async function logMeal(mealId) {
    try {
      const response = await fetch(`${API_URL}/api/food-logs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ meal_id: mealId })
      })
      const data = await response.json()
      if (!response.ok) throw new Error(data.detail || 'Could not log meal')
      setLogs(current => [{
        id: data.id,
        meal_id: data.meal.id,
        meal_name: data.meal.name,
        calories: Number(data.meal.calories) || 0,
        protein: Number(data.meal.protein) || 0,
        logged_at: data.logged_at
      }, ...current])
      setMessage(`${data.meal.name} added to your food log. Calories and protein totals updated.`)
    } catch (error) {
      setMessage(error.message)
    }
  }

  if (!user) return (
    <div className="auth-page"><div className="auth-card"><div className="brand auth-brand"><span className="brand-mark">N</span><span>NutriAI</span></div><span className="eyebrow">YOUR PERSONAL NUTRITION SPACE</span><h1>{authMode === 'login' ? 'Welcome back' : authMode === 'register' ? 'Create your account' : authMode === 'forgot' ? 'Forgot password?' : 'Set a new password'}</h1><p>Sign in to keep your food diary private and get meal ideas tailored to your goals.</p><form onSubmit={submitAuth}>{authMode === 'register' && <label>Your name<input value={authName} onChange={e => setAuthName(e.target.value)} placeholder="Full name" required minLength={2} /></label>}{authMode !== 'reset' && <label>Email address<input type="email" value={authEmail} onChange={e => setAuthEmail(e.target.value)} placeholder="you@example.com" required /></label>}{(authMode === 'login' || authMode === 'register') && <label>Password<input type="password" value={authPassword} onChange={e => setAuthPassword(e.target.value)} placeholder="At least 8 characters" required minLength={8} /></label>}{authMode === 'reset' && <label>New password<input type="password" value={newPassword} onChange={e => setNewPassword(e.target.value)} placeholder="At least 8 characters" required minLength={8} /></label>}{authError && <p className="auth-error">{authError}</p>}<button className="primary-button auth-submit" disabled={authLoading}>{authLoading ? 'Please wait…' : authMode === 'login' ? 'Sign in' : authMode === 'register' ? 'Create account' : authMode === 'forgot' ? 'Send reset link' : 'Update password'}</button></form>{authMode === 'login' && <div className="auth-switch"><button onClick={() => { setAuthMode('forgot'); setAuthError('') }}>Forgot password?</button></div>}<div className="auth-switch">{authMode === 'login' || authMode === 'forgot' || authMode === 'reset' ? "New to NutriAI?" : 'Already have an account?'} <button onClick={() => { setAuthMode(authMode === 'login' || authMode === 'forgot' || authMode === 'reset' ? 'register' : 'login'); setAuthError('') }}>{authMode === 'login' || authMode === 'forgot' || authMode === 'reset' ? 'Create account' : 'Sign in'}</button></div><small className="auth-foot">Your account keeps your nutrition diary separate from other users.</small></div></div>
  )

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark">N</span><span>NutriAI</span></div>
        <div className="side-label">WORKSPACE</div>
        <a className="nav-link active" href="#overview">▦ <span>Overview</span></a>
        <a className="nav-link" href="#recommendations">✦ <span>Meal recommendations</span></a>
        <a className="nav-link" href="#cart">🛒 <span>My cart ({cart.reduce((n, item) => n + item.quantity, 0)})</span></a>
        <a className="nav-link" href="#food-log">◷ <span>Food diary</span></a>
        <a className="nav-link" href="#about">ⓘ <span>About NutriAI</span></a>
        <div className="sidebar-bottom">
          <div className="avatar">NA</div>
          <div><strong>{user?.name || 'Nutrition journey'}</strong><small>{user?.email}</small></div><button className="logout-button" onClick={logout}>Log out</button>
        </div>
      </aside>

      <main className="main-content" id="overview">
        <header className="topbar">
          <div><span className="eyebrow">YOUR PERSONAL NUTRITION SPACE</span><h1>Good food. Better habits.</h1></div>
          <div className="api-pill"><span className={apiStatus === 'Connected' ? 'status-dot' : 'status-dot offline'} />{apiStatus}</div>
        </header>

        <section className="welcome-card">
          <div>
            <span className="welcome-tag">✦ YOUR DAILY RESET</span>
            <h2>Build a healthier routine,<br />one meal at a time.</h2>
            <p>Explore meal ideas matched to your goal and food preferences.</p>
            <a className="light-button" href="#recommendations">Explore recommendations <span>→</span></a>
          </div>
          <div className="welcome-art" aria-hidden="true"><div className="plate">🥗</div><span className="spark spark-one">✳</span><span className="spark spark-two">✦</span></div>
        </section>

        <section className="stats-grid">
          <article className="stat-card"><div className="stat-icon peach">♨</div><span>Logged calories</span><strong>{totals.calories.toLocaleString()} <small>kcal</small></strong><p>Total from your food diary</p></article>
          <article className="stat-card"><div className="stat-icon mint">◈</div><span>Logged protein</span><strong>{totals.protein.toFixed(1)} <small>g</small></strong><p>Total from your food diary</p></article>
          <article className="stat-card"><div className="stat-icon lilac">✦</div><span>Meals logged</span><strong>{logs.length} <small>meals</small></strong><p>Entries in your food diary</p></article>
        </section>

        <section className="section" id="recommendations">
          <div className="section-heading"><div><span className="eyebrow">MADE AROUND YOUR GOALS</span><h2>Find your next meal</h2></div><span className="section-note">Personalized starter recommendations</span></div>
          <form className="preferences-card" onSubmit={getRecommendations}>
            <label>What's your goal?
              <select value={goal} onChange={e => setGoal(e.target.value)}>
                <option value="weight_loss">Weight management</option>
                <option value="maintenance">Maintain current weight</option>
                <option value="muscle_gain">Build muscle</option>
              </select>
            </label>
            <label>Food preference
              <select value={diet} onChange={e => setDiet(e.target.value)}>
                <option value="vegetarian">Vegetarian</option>
                <option value="vegan">Vegan</option>
                <option value="non-vegetarian">Non-vegetarian</option>
              </select>
            </label>
            <label>Meal type
              <select value={mealType} onChange={e => setMealType(e.target.value)}>
                <option value="any">Any meal</option>
                <option value="breakfast">Breakfast</option>
                <option value="lunch">Lunch</option>
                <option value="dinner">Dinner</option>
              </select>
            </label>
            <label>Cuisine<select value={cuisine} onChange={e => setCuisine(e.target.value)}><option value="any">Any cuisine</option><option value="indian">Indian</option><option value="mediterranean">Mediterranean</option><option value="asian">Asian</option><option value="western">Western</option></select></label>
            <label>Allergies (comma-separated)<input value={allergies} onChange={e => setAllergies(e.target.value)} placeholder="e.g. milk, soy, egg" /></label>
            <label>Foods to avoid (comma-separated)<input value={dislikes} onChange={e => setDislikes(e.target.value)} placeholder="e.g. tofu, banana" /></label>
            <label>Maximum meal price<select value={maxPrice} onChange={e => setMaxPrice(Number(e.target.value))}><option value={500}>₹500</option><option value={550}>₹550</option><option value={600}>₹600</option><option value={650}>₹650</option><option value={700}>₹700</option></select></label>
            <button className="primary-button" disabled={loading}>{loading ? 'Finding meals…' : '✦ Get recommendations'}</button>
          </form>
          <form className="profile-save-row" onSubmit={saveProfile}><button className="cart-button" type="submit">Save my preferences</button><span role="status">{profileMessage}</span></form>
          {message && <p className="notice" role="status">{message}</p>}
          <div className="meal-grid">
            {recommendations.map(meal => (
              <article className="meal-card" key={meal.id}>
                <div className={`meal-emoji meal-${meal.id}`}>{({1:'🥙',2:'🫐',3:'🥗',4:'🍲',5:'🍗',6:'🥣',7:'🍳',8:'🍛'})[meal.id]}</div>
                <div className="meal-info"><span className="meal-type">{meal.meal_type} · {meal.diet}</span><h3>{meal.name}</h3><div className="meal-price"><span>Meal price</span><strong>₹{getMealPrice(meal).toLocaleString('en-IN')}</strong></div>
                  <div className="nutrition-row"><span>{meal.calories} kcal</span><span>{meal.protein}g protein</span></div>
                  <p>{meal.reason}</p>
                  <div className="meal-actions"><button className="cart-button" onClick={() => addToCart(meal)}>+ Add to cart</button><button className="text-button" onClick={() => logMeal(meal.id)}>Add to food diary</button></div><div className="feedback-actions"><span>Was this useful?</span><button type="button" onClick={() => sendFeedback(meal.id, 1)} aria-label={`Like ${meal.name}`}>👍</button><button type="button" onClick={() => sendFeedback(meal.id, -1)} aria-label={`Dislike ${meal.name}`}>👎</button></div>
                </div>
              </article>
            ))}
          </div>
          {recommendations.length === 0 && <div className="empty-state"><span>🥑</span><strong>Your meal ideas will appear here</strong><p>Choose your preferences above and get your first recommendations.</p></div>}
        </section>

        <section className="section cart-section" id="cart">
          <div className="section-heading"><div><span className="eyebrow">YOUR SELECTED MEALS</span><h2>My cart</h2></div><span className="section-note">{cart.reduce((n, item) => n + item.quantity, 0)} items</span></div>
          <div className="diary-card cart-card">
            {cart.length === 0 ? <p className="diary-empty">Your cart is empty. Add meals from your AI recommendations above.</p> : <>
              {cart.map(item => <div className="diary-row cart-row" key={item.id}>
                <div className="diary-icon">🍽️</div><div className="diary-name"><strong>{item.name}</strong><small>{item.calories} kcal · {item.protein}g protein · ₹{getMealPrice(item).toLocaleString('en-IN')} each</small></div>
                <div className="quantity-control"><button aria-label={`Decrease ${item.name} quantity`} onClick={() => changeCartQuantity(item.id, -1)}>−</button><strong>{item.quantity}</strong><button aria-label={`Increase ${item.name} quantity`} onClick={() => changeCartQuantity(item.id, 1)}>+</button></div>
                <button className="remove-button" onClick={() => removeFromCart(item.id)}>Remove</button>
              </div>)}
              <div className="cart-summary"><strong>Cart total</strong><span>{cart.reduce((n, item) => n + item.calories * item.quantity, 0)} kcal</span><span>{cart.reduce((n, item) => n + item.protein * item.quantity, 0).toFixed(1)}g protein</span><span>₹{cart.reduce((n, item) => n + getMealPrice(item) * item.quantity, 0).toLocaleString("en-IN")}</span></div>
            </>}
          </div>
        </section>

        <section className="section diary-section" id="food-log">
          <div className="section-heading"><div><span className="eyebrow">YOUR RECENT ACTIVITY</span><h2>Food diary</h2></div><span className="section-note">{logs.length} entries</span></div>
          <div className="diary-card">
            {logs.length === 0 ? <p className="diary-empty">No meals logged yet. Add a recommended meal to get started.</p> :
              logs.map(log => <div className="diary-row" key={log.id}><div className="diary-icon">🍽️</div><div className="diary-name"><strong>{log.meal_name}</strong><small>{new Date(log.logged_at).toLocaleString()}</small></div><div className="diary-values"><strong>{log.calories} kcal</strong><small>{log.protein}g protein</small></div></div>)}
          </div>
        </section>
        <section className="section about-section" id="about">
          <div className="section-heading"><div><span className="eyebrow">GET TO KNOW THE PLATFORM</span><h2>About NutriAI</h2></div><span className="section-note">Nutrition guidance made personal</span></div>
          <div className="about-intro">
            <span className="about-mark">N</span>
            <div><h3>Small, thoughtful choices for healthier everyday habits.</h3>
              <p>NutriAI is a personalized nutrition companion that helps you explore meal ideas based on your health goals, food preferences and dietary needs. It brings meal discovery, nutrition details and food tracking together in one simple place.</p>
            </div>
          </div>
          <div className="about-grid">
            <article className="about-card"><span>🎯</span><h3>Personalized preferences</h3><p>Choose your goal, diet type, cuisine, allergies, foods to avoid and meal budget to shape your suggestions.</p></article>
            <article className="about-card"><span>🥗</span><h3>Meal recommendations</h3><p>Explore meal ideas with calorie and protein information, plus a short explanation of why each meal may suit your selected goal.</p></article>
            <article className="about-card"><span>📊</span><h3>Nutrition tracking</h3><p>Add meals to your food diary and keep track of the calories and protein recorded in your account.</p></article>
            <article className="about-card"><span>🛒</span><h3>Meal cart and feedback</h3><p>Save meal choices in your cart and share likes or dislikes to influence future recommendations.</p></article>
          </div>
          <div className="about-note"><strong>How it works</strong><p>Set your preferences, request recommendations, review the nutrition details, and add meals to your diary whenever you want. NutriAI uses nutrition-based ranking and can use optional AI-assisted ranking when its AI service is configured.</p></div>
          <p className="about-disclaimer">Please note: NutriAI is a learning-project demo. Meal nutrition values and prices are illustrative, not verified restaurant listings. Recommendations are general information and are not a substitute for advice from a qualified healthcare professional. Allergy filters depend on the demo ingredient data and cannot guarantee allergen safety.</p>
        </section>
        <footer>NutriAI · Built as an AI full-stack learning project <span>Demo data · Not medical advice</span></footer>
      </main>
    </div>
  )
}

export default App
