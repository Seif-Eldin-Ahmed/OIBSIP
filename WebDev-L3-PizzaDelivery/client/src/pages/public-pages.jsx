import { useEffect, useMemo, useRef, useState } from "react";
import { apiRequest } from "../services/api.js";
import { PizzaImage } from "../components/pizza-image.jsx";
import {
  AppLink,
  useAuth,
  useCart,
  useNavigation,
} from "../context/app-context.jsx";
import {
  EmptyState,
  ErrorMessage,
  Loading,
  Notice,
  PageHeading,
  Price,
} from "../components/components.jsx";

function useQuery() {
  const { path } = useNavigation();
  return new URLSearchParams(path.split("?")[1] || "");
}
function moveNamedOptionFirst(items, name) {
  const first = items.find((item) => item.name === name);
  return first
    ? [first, ...items.filter((item) => item !== first)]
    : items;
}
function useAsync(url, auth = false, fetchAllPages = false) {
  const [state, setState] = useState({
    loading: true,
    error: "",
    value: null,
    key: "",
  });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    const request = async () => {
      const firstPage = await apiRequest(url, { auth });
      const totalPages = firstPage.pagination?.totalPages || 1;
      if (!fetchAllPages || totalPages <= 1) return firstPage;

      const [path, query = ""] = url.split("?");
      const params = new URLSearchParams(query);
      const remainingPages = await Promise.all(
        Array.from({ length: totalPages - 1 }, (_, index) => {
          const pageParams = new URLSearchParams(params);
          pageParams.set("page", String(index + 2));
          return apiRequest(`${path}?${pageParams}`, { auth });
        }),
      );
      return {
        ...firstPage,
        data: [
          ...(firstPage.data || []),
          ...remainingPages.flatMap((page) => page.data || []),
        ],
      };
    };
    request()
      .then((value) => {
        if (live)
          setState({
            loading: false,
            error: "",
            value,
            key: url,
          });
      })
      .catch((error) => {
        if (live)
          setState({
            loading: false,
            error: error.message,
            value: null,
            key: url,
          });
      });
    return () => {
      live = false;
    };
  }, [url, auth, fetchAllPages, tick]);
  return {
    loading: state.loading || state.key !== url,
    error: state.key === url ? state.error : "",
    value: state.key === url ? state.value : null,
    retry: () => {
      setState((current) => ({
        ...current,
        loading: true,
        error: "",
      }));
      setTick((n) => n + 1);
    },
  };
}

export function HomePage() {
  const catalog = useAsync(
    "/pizzas?isAvailable=true&sort=newest&page=1&limit=100",
    false,
    true,
  );
  const featuredNames = ["Margherita", "Pepperoni", "Four Cheese"];
  const featuredPizzas = featuredNames
    .map((name) =>
      catalog.value?.data?.find(
        (pizza) => pizza.name === name && pizza.isAvailable,
      ),
    )
    .filter(Boolean);
  return (
    <>
      <section className="production-hero">
        <div className="hero-content">
          <span className="eyebrow">
            GOOD THINGS TAKE DOUGH
          </span>
          <h1>
            A little slice
            <br />
            of <em>Naples.</em>
          </h1>
          <p>
            Slow-fermented dough. Bright, beautiful
            ingredients. Straight to your door, while it’s
            still hot.
          </p>
          <AppLink className="primary-action" to="/menu">
            Find your pizza <b>↗</b>
          </AppLink>
          <div className="hero-note">
            48 HOURS OF FERMENTATION <i>·</i> ZERO SHORTCUTS{" "}
            <i>·</i> ALL HEART
          </div>
        </div>
        <div className="production-hero-image" />
      </section>
      <section className="home-favorites">
        <PageHeading
          eyebrow="THE CROWD PLEASERS"
          title="A few house favorites"
          copy="Hand-stretched, hearth-baked and ready for a new home."
          action={
            <AppLink className="inline-action" to="/menu">
              The full menu →
            </AppLink>
          }
        />
        {catalog.loading ? (
          <Loading label="Bringing up the menu…" />
        ) : catalog.error ? (
          <ErrorMessage
            error={catalog.error}
            onRetry={catalog.retry}
          />
        ) : (
          <PizzaCards pizzas={featuredPizzas} />
        )}
      </section>
      <section className="production-promo">
        <div>
          <span className="eyebrow">
            YOUR PIZZA, YOUR RULES
          </span>
          <h2>
            Feeling a little
            <br />
            <em>creative?</em>
          </h2>
          <AppLink className="outline-action" to="/builder">
            Build your own ↗
          </AppLink>
        </div>
        <span className="promo-stamp">✳</span>
      </section>
    </>
  );
}

function PizzaCards({ pizzas }) {
  if (!pizzas.length)
    return (
      <EmptyState
        title="The ovens are quiet for a moment."
        copy="There are no available pizzas right now. Check back soon."
      />
    );
  return (
    <div className="product-grid">
      {pizzas.map((pizza) => (
        <article className="product-card" key={pizza._id}>
          <AppLink
            to={`/pizzas/${pizza._id}`}
            className="product-image-link"
          >
            <PizzaImage
              className="product-image"
              src={pizza.image}
              alt={`${pizza.name} pizza`}
            >
              <span>Pomodoro original</span>
            </PizzaImage>
          </AppLink>
          <div className="product-card-body">
            <div>
              <span className="product-kicker">
                WOOD-FIRED FAVORITE
              </span>
              <h3>
                <AppLink to={`/pizzas/${pizza._id}`}>
                  {pizza.name}
                </AppLink>
              </h3>
            </div>
            <strong>
              <Price value={pizza.basePrice} />
            </strong>
            <p>{pizza.description}</p>
            <AppLink
              className="product-link"
              to={`/pizzas/${pizza._id}`}
            >
              See details and customize <span>↗</span>
            </AppLink>
          </div>
        </article>
      ))}
    </div>
  );
}

export function MenuPage() {
  const [filters, setFilters] = useState({
    minPrice: "",
    maxPrice: "",
    sort: "newest",
    page: 1,
  });
  const params = new URLSearchParams({
    isAvailable: "true",
    sort: filters.sort,
    page: String(filters.page),
    limit: "12",
  });
  if (filters.minPrice)
    params.set("minPrice", filters.minPrice);
  if (filters.maxPrice)
    params.set("maxPrice", filters.maxPrice);
  const result = useAsync(`/pizzas?${params}`);
  return (
    <>
      <PageHeading
        eyebrow="THE MENU · MADE WITH FEELING"
        title="Pizza, the way it should be."
        copy="A short menu, a long fermentation, and not a pineapple in sight."
        action={
          <span className="result-count">
            {result.value?.pagination?.totalResults ?? "—"}{" "}
            MENU ITEMS
          </span>
        }
      />
      <div className="catalog-controls">
        <label>
          Price from
          <input
            type="number"
            min="0"
            value={filters.minPrice}
            onChange={(event) =>
              setFilters({
                ...filters,
                minPrice: event.target.value,
                page: 1,
              })
            }
            placeholder="Any"
          />
        </label>
        <label>
          To
          <input
            type="number"
            min="0"
            value={filters.maxPrice}
            onChange={(event) =>
              setFilters({
                ...filters,
                maxPrice: event.target.value,
                page: 1,
              })
            }
            placeholder="Any"
          />
        </label>
        <label>
          Sort by
          <select
            value={filters.sort}
            onChange={(event) =>
              setFilters({
                ...filters,
                sort: event.target.value,
                page: 1,
              })
            }
          >
            <option value="newest">Newest</option>
            <option value="price_asc">
              Price: low to high
            </option>
            <option value="price_desc">
              Price: high to low
            </option>
            <option value="name_asc">Name: A–Z</option>
          </select>
        </label>
        <button
          className="clear-filters"
          onClick={() =>
            setFilters({
              minPrice: "",
              maxPrice: "",
              sort: "newest",
              page: 1,
            })
          }
        >
          Clear filters
        </button>
      </div>
      {result.loading ? (
        <Loading label="Finding your next favorite…" />
      ) : result.error ? (
        <ErrorMessage
          error={result.error}
          onRetry={result.retry}
        />
      ) : (
        <>
          <PizzaCards pizzas={result.value.data || []} />
          <Pagination
            pagination={result.value.pagination}
            onPage={(page) =>
              setFilters({ ...filters, page })
            }
          />
        </>
      )}
    </>
  );
}

function Pagination({ pagination, onPage }) {
  if (!pagination || pagination.totalPages < 2) return null;
  return (
    <div className="pagination">
      <span>
        Page {pagination.page} of {pagination.totalPages}
      </span>
      <div>
        <button
          disabled={pagination.page <= 1}
          onClick={() => onPage(pagination.page - 1)}
        >
          ← Previous
        </button>
        <button
          disabled={
            pagination.page >= pagination.totalPages
          }
          onClick={() => onPage(pagination.page + 1)}
        >
          Next →
        </button>
      </div>
    </div>
  );
}

export function PizzaDetailsPage({ id }) {
  const result = useAsync(
    `/pizzas/${encodeURIComponent(id)}`,
  );
  if (result.loading)
    return <Loading label="Opening the pizza details…" />;
  if (result.error)
    return (
      <ErrorMessage
        error={result.error}
        onRetry={result.retry}
      />
    );
  const pizza = result.value.data;
  return (
    <>
      <AppLink to="/menu" className="back-link">
        ← Back to menu
      </AppLink>
      <div className="pizza-detail-layout">
        <PizzaImage
          className="pizza-detail-image"
          src={pizza.image}
          alt={`${pizza.name} pizza`}
        />
        <div className="pizza-detail-copy">
          <span className="eyebrow">
            POMODORO ORIGINALS
          </span>
          <h1>
            {pizza.name}
            <br />
            <em>made slowly.</em>
          </h1>
          <p>{pizza.description}</p>
          <div className="detail-base-price">
            <span>Base price</span>
            <b>
              <Price value={pizza.basePrice} />
            </b>
          </div>
          <Notice>
            Final pricing is calculated by the pizza builder
            after you choose size and available ingredients.
          </Notice>
          <AppLink
            className="primary-action"
            to={`/builder?pizzaId=${encodeURIComponent(pizza._id)}`}
          >
            Customize this pizza <b>↗</b>
          </AppLink>
        </div>
      </div>
    </>
  );
}

const NO_CHEESE_ID = "__no_cheese__";
const noCheeseOption = {
  _id: NO_CHEESE_ID,
  name: "No Cheese",
  price: 0,
  noCheese: true,
};
const initialBuilder = {
  pizzaId: "",
  sizeId: "",
  baseId: "",
  sauceId: "",
  cheeseId: "",
  vegetableIds: [],
};
export function BuilderPage() {
  const query = useQuery();
  const requestedPizza = query.get("pizzaId") || "";
  const options = useAsync("/pizza-builder/options");
  const [chosen, setChosen] = useState(initialBuilder);
  const [quantity, setQuantity] = useState(1);
  const [priceResult, setPriceResult] = useState({
    key: "",
    value: null,
  });
  const [priceErrorResult, setPriceErrorResult] = useState({
    key: "",
    value: "",
  });
  const [sizePriceResults, setSizePriceResults] = useState({});
  const sizePriceCacheRef = useRef({});
  const sizePriceRequestsRef = useRef({});
  const [pendingPriceKey, setPendingPriceKey] =
    useState("");
  const { add } = useCart();
  const { navigate } = useNavigation();
  const data = options.value?.data;
  const selection = useMemo(() => {
    if (!data) return chosen;
    const choose = (list, id, fallback = "") =>
      list.some((item) => item._id === id)
        ? id
        : list[0]?._id || fallback;
    return {
      pizzaId: choose(
        data.pizzas,
        chosen.pizzaId || requestedPizza,
      ),
      sizeId: choose(
        data.sizes,
        chosen.sizeId ||
          data.sizes.find(
            (size) => size.name.toLowerCase() === "medium",
          )?._id,
      ),
      baseId: choose(data.bases, chosen.baseId),
      sauceId: choose(data.sauces, chosen.sauceId),
      cheeseId:
        chosen.cheeseId === NO_CHEESE_ID
          ? NO_CHEESE_ID
          : choose(data.cheeses, chosen.cheeseId),
      vegetableIds: chosen.vegetableIds.filter((id) =>
        data.vegetables.some((item) => item._id === id),
      ),
    };
  }, [data, chosen, requestedPizza]);
  const selectionKey = JSON.stringify(selection);
  const sizePriceKey = selection.pizzaId;
  const confirmedSizePrices =
    sizePriceResults[sizePriceKey] || {};
  const confirmedPrice =
    priceResult.key === selectionKey
      ? priceResult.value
      : null;
  const displayedPrice = confirmedPrice;
  const priceError =
    priceErrorResult.key === selectionKey
      ? priceErrorResult.value
      : "";
  const calculating = pendingPriceKey === selectionKey;
  const hasRequiredSelection = Boolean(
    selection.pizzaId &&
      selection.sizeId &&
      selection.baseId &&
      selection.sauceId &&
      selection.cheeseId,
  );
  const priceUpdating =
    hasRequiredSelection && !confirmedPrice && !priceError;
  useEffect(() => {
    if (
      !data?.sizes?.length ||
      !selection.pizzaId ||
      !selection.baseId ||
      !selection.sauceId ||
      !selection.cheeseId
    )
      return undefined;

    let live = true;
    const cachedPrices = sizePriceCacheRef.current[sizePriceKey] || {};
    const missingSizes = data.sizes.filter(
      (size) => cachedPrices[size._id] === undefined,
    );
    if (!missingSizes.length) return undefined;

    const currentSelection = JSON.parse(selectionKey);
    const requests = missingSizes.map((size) => {
      const requestKey = `${sizePriceKey}:${size._id}`;
      let request = sizePriceRequestsRef.current[requestKey];
      if (!request) {
        request = apiRequest("/pizza-builder/calculate", {
          method: "POST",
          auth: false,
          body: { ...currentSelection, sizeId: size._id },
        }).then((payload) => ({
          sizeId: size._id,
          adjustedBasePrice:
            payload.data?.pricing?.adjustedBasePrice,
        }));
        sizePriceRequestsRef.current[requestKey] = request;
        request.then(
          () => {
            if (sizePriceRequestsRef.current[requestKey] === request)
              delete sizePriceRequestsRef.current[requestKey];
          },
          () => {
            if (sizePriceRequestsRef.current[requestKey] === request)
              delete sizePriceRequestsRef.current[requestKey];
          },
        );
      }
      return request;
    });

    Promise.allSettled(requests).then((results) => {
      const prices = {};
      results.forEach((result) => {
        if (
          result.status === "fulfilled" &&
          typeof result.value.adjustedBasePrice === "number" &&
          Number.isFinite(result.value.adjustedBasePrice) &&
          result.value.adjustedBasePrice >= 0
        ) {
          prices[result.value.sizeId] =
            result.value.adjustedBasePrice;
        }
      });
      if (live && Object.keys(prices).length) {
        const updatedPrices = {
          ...sizePriceCacheRef.current[sizePriceKey],
          ...prices,
        };
        sizePriceCacheRef.current[sizePriceKey] = updatedPrices;
        setSizePriceResults((current) => ({
          ...current,
          [sizePriceKey]: updatedPrices,
        }));
      }
    });

    return () => {
      live = false;
    };
  }, [
    data?.sizes,
    selectionKey,
    selection.pizzaId,
    selection.baseId,
    selection.sauceId,
    selection.cheeseId,
    sizePriceKey,
  ]);
  useEffect(() => {
    if (
      !selection.pizzaId ||
      !selection.sizeId ||
      !selection.baseId ||
      !selection.sauceId ||
      !selection.cheeseId
    )
      return undefined;
    let live = true;
    const timeout = window.setTimeout(() => {
      setPendingPriceKey(selectionKey);
      setPriceErrorResult({ key: selectionKey, value: "" });
      apiRequest("/pizza-builder/calculate", {
        method: "POST",
        auth: false,
        body: JSON.parse(selectionKey),
      })
        .then((payload) => {
          if (live)
            setPriceResult({
              key: selectionKey,
              value: payload.data,
            });
        })
        .catch((error) => {
          if (live)
            setPriceErrorResult({
              key: selectionKey,
              value: error.message,
            });
        })
        .finally(() => {
          if (live)
            setPendingPriceKey((current) =>
              current === selectionKey ? "" : current,
            );
        });
    }, 150);
    return () => {
      live = false;
      window.clearTimeout(timeout);
    };
  }, [
    selectionKey,
    selection.pizzaId,
    selection.sizeId,
    selection.baseId,
    selection.sauceId,
    selection.cheeseId,
    selection.vegetableIds,
  ]);
  const update = (key, value) =>
    setChosen((old) => ({ ...old, [key]: value }));
  const addToBag = () => {
    if (!confirmedPrice || calculating || !data) return;
    add({
      selection,
      quantity,
      snapshot: {
        pizza: confirmedPrice.pizza.name,
        size: confirmedPrice.size.name,
        ingredients: [
          confirmedPrice.base.name,
          confirmedPrice.sauce.name,
          confirmedPrice.cheese.name,
          ...confirmedPrice.vegetables.map((item) => item.name),
        ],
      },
    });
    navigate("/cart");
  };
  if (options.loading)
    return <Loading label="Gathering fresh ingredients…" />;
  if (options.error)
    return (
      <ErrorMessage
        error={options.error}
        onRetry={options.retry}
      />
    );
  const ingredientSelect = (title, key, items) => (
    <label className="builder-select">
      {title}
      <select
        value={selection[key]}
        onChange={(event) =>
          update(key, event.target.value)
        }
        required
      >
        <option value="">
          Choose {title.toLowerCase()}
        </option>
        {items.map((item) => {
          const rawPrice =
            key === "pizzaId" ? item.basePrice : item.price;
          const numericPrice =
            typeof rawPrice === "number"
              ? rawPrice
              : typeof rawPrice === "string" && rawPrice.trim()
                ? Number(rawPrice)
                : Number.NaN;
          const hasValidPrice =
            Number.isFinite(numericPrice) && numericPrice >= 0;
          const priceLabel = !hasValidPrice
            ? ""
            : key === "pizzaId"
              ? ` — EGP ${numericPrice}`
            : item.noCheese || numericPrice === 0
              ? " · Free (EGP 0)"
              : ` · + EGP ${numericPrice.toFixed(2)}`;

          return (
            <option key={item._id} value={item._id}>
              {item.name}
              {priceLabel}
            </option>
          );
        })}
      </select>
    </label>
  );
  if (
    !data?.pizzas?.length ||
    !data.sizes?.length ||
    !data.bases?.length ||
    !data.sauces?.length ||
    !data.cheeses?.length
  )
    return (
      <EmptyState
        title="We’re restocking the builder."
        copy="There aren’t enough available ingredients to build a pizza right now."
      />
    );
  const selectedPizza = data.pizzas.find(
    (item) => item._id === selection.pizzaId,
  );
  return (
    <>
      <PageHeading
        eyebrow="THE PIZZA IS YOURS"
        title="Make it your own."
        copy="Choose your pizza, size and ingredients. We’ll calculate the price from the current menu."
      />
      <div className="builder-production-layout">
        <div className="builder-form">
          <section>
            <div className="builder-step-title">
              <span>01</span>
              <div>
                <h2>Start with a pizza</h2>
                <small>Choose your base recipe</small>
              </div>
            </div>
            {ingredientSelect(
              "Pizza",
              "pizzaId",
              data.pizzas,
            )}
          </section>
          <section>
            <div className="builder-step-title">
              <span>02</span>
              <div>
                <h2>Pick your size</h2>
                <small>All available sizes</small>
              </div>
            </div>
            <div className="size-grid">
              {data.sizes.map((size) => (
                <button
                  className={
                    selection.sizeId === size._id
                      ? "selected"
                      : ""
                  }
                  key={size._id}
                  onClick={() => update("sizeId", size._id)}
                >
                  <b>{size.name}</b>
                  <small>
                    {size.priceMultiplier}× base
                  </small>
                  <small>
                    {confirmedSizePrices[size._id] !== undefined ? (
                      <Price value={confirmedSizePrices[size._id]} />
                    ) : (
                      "—"
                    )}
                  </small>
                </button>
              ))}
            </div>
          </section>
          <section>
            <div className="builder-step-title">
              <span>03</span>
              <div>
                <h2>Build your layers</h2>
                <small>
                  Choose one from each required group
                </small>
              </div>
            </div>
            <div className="builder-ingredient-grid">
              {ingredientSelect(
                "Base",
                "baseId",
                moveNamedOptionFirst(data.bases, "Thin Crust"),
              )}
              {ingredientSelect(
                "Sauce",
                "sauceId",
                moveNamedOptionFirst(
                  data.sauces,
                  "Classic Tomato",
                ),
              )}
              {ingredientSelect(
                "Cheese",
                "cheeseId",
                [noCheeseOption, ...data.cheeses],
              )}
            </div>
            <fieldset className="vegetable-options">
              <legend>Optional vegetables</legend>
              {data.vegetables.length ? (
                data.vegetables.map((vegetable) => (
                  <label key={vegetable._id}>
                    <input
                      type="checkbox"
                      checked={selection.vegetableIds.includes(
                        vegetable._id,
                      )}
                      onChange={(event) =>
                        update(
                          "vegetableIds",
                          event.target.checked
                            ? [
                                ...selection.vegetableIds,
                                vegetable._id,
                              ]
                            : selection.vegetableIds.filter(
                                (id) =>
                                  id !== vegetable._id,
                              ),
                        )
                      }
                    />
                    <span>{vegetable.name}</span>
                    <small>
                      + <Price value={vegetable.price} />
                    </small>
                  </label>
                ))
              ) : (
                <p>
                  No vegetables are currently available.
                </p>
              )}
            </fieldset>
          </section>
        </div>
        <aside className="builder-price-card">
          <span className="eyebrow">YOUR CREATION</span>
          <h2>{selectedPizza?.name || "Choose your pizza"}</h2>
          <PizzaImage
            className="builder-summary-image"
            src={selectedPizza?.image || "/images/pizzas/margherita.webp"}
            alt={selectedPizza?.name || "Margherita pizza"}
          />
          <p>
            {data.sizes.find(
              (item) => item._id === selection.sizeId,
            )?.name || "Choose a size"}{" "}
            ·{" "}
            {[
              selection.baseId,
              selection.sauceId,
              selection.cheeseId,
            ]
              .map(
                (id) =>
                  [
                    ...data.bases,
                    ...data.sauces,
                    noCheeseOption,
                    ...data.cheeses,
                  ].find((item) => item._id === id)?.name,
              )
              .filter(Boolean)
              .join(" · ")}
          </p>
          <div
            className="builder-price-status"
            aria-live="polite"
            aria-atomic="true"
          >
            {priceError ? (
              <Notice tone="error">{priceError}</Notice>
            ) : priceUpdating ? (
              <div className="inline-loading">
                <span className="spinner" />
                {displayedPrice
                  ? "Updating; showing last confirmed price..."
                  : "Calculating your price..."}
              </div>
            ) : confirmedPrice ? (
              <p className="price-help">
                Price confirmed for this selection.
              </p>
            ) : (
              <p className="price-help">
                Select all required options to see the current
                price.
              </p>
            )}
          </div>
          <div className="price-breakdown">
            <div>
              <span>Adjusted pizza base</span>
              <b>
                {displayedPrice ? (
                  <Price
                    value={displayedPrice.pricing.adjustedBasePrice}
                  />
                ) : (
                  "-"
                )}
              </b>
            </div>
            <div>
              <span>Selected ingredients</span>
              <b>
                {displayedPrice ? (
                  <Price
                    value={displayedPrice.pricing.ingredientsPrice}
                  />
                ) : (
                  "-"
                )}
              </b>
            </div>
            <div className="grand-total">
              <span>Price per pizza</span>
              <b>
                {displayedPrice ? (
                  <Price
                    value={displayedPrice.pricing.finalPrice}
                  />
                ) : (
                  "-"
                )}
              </b>
            </div>
          </div>
          <label className="quantity-control">
            Quantity
            <input
              type="number"
              min="1"
              max="100"
              value={quantity}
              onChange={(event) =>
                setQuantity(
                  Math.max(
                    1,
                    Math.min(
                      100,
                      Number(event.target.value) || 1,
                    ),
                  ),
                )
              }
            />
          </label>
          <button
            className="primary-action full-width"
            disabled={!confirmedPrice || calculating}
            onClick={addToBag}
          >
            Add to your bag{" "}
            <b>
              {confirmedPrice ? (
                <Price
                  value={
                    confirmedPrice.pricing.finalPrice * quantity
                  }
                />
              ) : (
                "—"
              )}
            </b>
          </button>
          <small className="small-muted">
            Price is calculated by the menu API.
          </small>
        </aside>
      </div>
    </>
  );
}

export function CartPage() {
  const { items, remove, setQuantity } = useCart();
  const [priceState, setPriceState] = useState({
    key: "",
    prices: {},
    error: "",
  });
  const { navigate } = useNavigation();
  const priceQuery = JSON.stringify(
    items.map(({ key, selection }) => ({ key, selection })),
  );
  useEffect(() => {
    let live = true;
    const configs = JSON.parse(priceQuery);
    if (!configs.length) return undefined;
    Promise.all(
      configs.map((item) =>
        apiRequest("/pizza-builder/calculate", {
          method: "POST",
          auth: false,
          body: item.selection,
        }).then((response) => [item.key, response.data]),
      ),
    )
      .then((entries) => {
        if (live)
          setPriceState({
            key: priceQuery,
            prices: Object.fromEntries(entries),
            error: "",
          });
      })
      .catch((cause) => {
        if (live)
          setPriceState({
            key: priceQuery,
            prices: {},
            error: cause.message,
          });
      });
    return () => {
      live = false;
    };
  }, [priceQuery]);
  const prices = useMemo(
    () =>
      priceState.key === priceQuery
        ? priceState.prices
        : {},
    [priceState, priceQuery],
  );
  const error =
    priceState.key === priceQuery ? priceState.error : "";
  const loading =
    items.length > 0 && priceState.key !== priceQuery;
  const total = useMemo(
    () =>
      items.reduce(
        (sum, item) =>
          sum +
          Number(
            prices[item.key]?.pricing?.finalPrice || 0,
          ) *
            item.quantity,
        0,
      ),
    [items, prices],
  );
  if (!items.length)
    return (
      <>
        <PageHeading
          eyebrow="YOUR LITTLE CORNER OF NAPLES"
          title="Your bag is taking a breather."
          copy="Add something lovely from the menu to get started."
        />
        <EmptyState
          title="No pizzas just yet."
          copy="Build a pizza or choose one from the menu."
          action={
            <div className="empty-actions">
              <button
                className="primary-action"
                onClick={() => navigate("/menu")}
              >
                Browse the menu ↗
              </button>
              <button
                className="outline-action"
                onClick={() => navigate("/builder")}
              >
                Build a pizza
              </button>
            </div>
          }
        />
      </>
    );
  return (
    <>
      <PageHeading
        eyebrow="YOUR LITTLE CORNER OF NAPLES"
        title="The good stuff."
        copy="Your choices are saved in this browser until checkout."
      />
      <div className="cart-production-layout">
        <div className="cart-lines">
          {items.map((item) => {
            const detail = prices[item.key];
            return (
              <article className="cart-line" key={item.key}>
                <PizzaImage
                  className="cart-line-image"
                  src={detail?.pizza?.image}
                  alt={`${detail?.pizza?.name || item.snapshot?.pizza || "Pizza"} pizza`}
                />
                <div className="cart-line-content">
                  <span className="product-kicker">
                    CUSTOM BUILT
                  </span>
                  <h2>
                    {detail?.pizza?.name ||
                      item.snapshot?.pizza ||
                      "Custom pizza"}
                  </h2>
                  <p>
                    {item.snapshot?.size || "Size selected"}{" "}
                    ·{" "}
                    {item.snapshot?.ingredients?.join(
                      " · ",
                    )}
                  </p>
                  <label>
                    Quantity
                    <input
                      type="number"
                      min="1"
                      max="100"
                      value={item.quantity}
                      onChange={(event) =>
                        setQuantity(
                          item.key,
                          Math.max(
                            1,
                            Math.min(
                              100,
                              Number(event.target.value) ||
                                1,
                            ),
                          ),
                        )
                      }
                    />
                  </label>
                  <button
                    className="remove-button"
                    onClick={() => remove(item.key)}
                  >
                    Remove
                  </button>
                </div>
                <strong>
                  {loading ? (
                    "…"
                  ) : detail ? (
                    <Price
                      value={
                        detail.pricing.finalPrice *
                        item.quantity
                      }
                    />
                  ) : (
                    "—"
                  )}
                </strong>
              </article>
            );
          })}
          <button
            className="inline-action"
            onClick={() => navigate("/menu")}
          >
            ← Add another pizza
          </button>
        </div>
        <aside className="order-summary-card">
          <span className="eyebrow">A QUICK RECAP</span>
          <h2>Order summary</h2>
          <div>
            <span>
              Items (
              {items.reduce(
                (sum, item) => sum + item.quantity,
                0,
              )}
              )
            </span>
            <b>
              {loading ? (
                "Updating…"
              ) : (
                <Price value={total} />
              )}
            </b>
          </div>
          <div className="summary-total">
            <span>Delivery</span>
            <b>Calculated by the server</b>
          </div>
          {error && (
            <Notice tone="error">
              Could not update one of these prices: {error}
            </Notice>
          )}
          <Notice>
            Final order totals are recalculated by the
            backend when you place your order.
          </Notice>
          <button
            className="primary-action full-width"
            disabled={
              loading ||
              Boolean(error) ||
              !Object.keys(prices).length
            }
            onClick={() => navigate("/checkout")}
          >
            Continue to delivery <b>↗</b>
          </button>
        </aside>
      </div>
    </>
  );
}

export function AuthPage({
  mode = "login",
  isAdmin = false,
}) {
  const isLogin = mode === "login";

  const { login } = useAuth();
  const { navigate, path } = useNavigation();

  const [form, setForm] = useState({
    name: "",
    email: "",
    password: "",
  });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const submit = async (event) => {
    event.preventDefault();
    setError("");
    setMessage("");

    if (!isLogin && form.name.trim().length < 3) {
      setError("Name must be at least 3 characters.");
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) {
      setError("Enter a valid email address.");
      return;
    }

    if (form.password.length < (isLogin ? 1 : 8)) {
      setError(
        isLogin
          ? "Enter your password."
          : "Password must be at least 8 characters.",
      );
      return;
    }

    setBusy(true);

    try {
      if (isLogin) {
        await login(
          isAdmin ? "/auth/admin/login" : "/auth/login",
          { email: form.email, password: form.password },
        );

        const next = new URLSearchParams(
          path.split("?")[1] || "",
        ).get("next");
        const safeNext =
          next?.startsWith("/") && !next.startsWith("//")
            ? next
            : "/account";

        navigate(isAdmin ? "/admin" : safeNext);
      } else {
        const payload = await apiRequest("/auth/register", {
          method: "POST",
          auth: false,
          body: form,
        });

        setMessage(
          payload.message ||
            "Account created. Check your email to verify your account.",
        );
      }
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-production-layout">
      <div className="auth-production-art">
        <span>
          GOOD FOOD.
          <br />
          <em>GOOD COMPANY.</em>
        </span>
      </div>

      <div className="auth-production-form">
        <span className="eyebrow">
          {isLogin
            ? isAdmin
              ? "RESTAURANT TOOLS"
              : "WELL, HELLO AGAIN"
            : "COME ON IN"}
        </span>

        <h1>
          {isLogin ? "Good to see" : "Make yourself"}
          <br />
          <em>{isLogin ? "you again." : "at home."}</em>
        </h1>

        <p>
          {isLogin
            ? "Your next favorite pizza is just around the corner."
            : "Create an account to place orders and keep up with delivery."}
        </p>

        {error && <Notice tone="error">{error}</Notice>}

        {isLogin &&
          !isAdmin &&
          error.toLowerCase().includes("verif") && (
            <Notice tone="warning">
              Your email needs verification.{" "}
              <AppLink
                to={`/verify-email?email=${encodeURIComponent(form.email)}`}
              >
                Resend the verification email
              </AppLink>
              .
            </Notice>
          )}

        {message && (
          <Notice tone="success">
            {message} <AppLink to="/login">Sign in</AppLink>
          </Notice>
        )}

        <form onSubmit={submit}>
          {!isLogin && (
            <label>
              Your name
              <input
                autoComplete="name"
                required
                minLength="3"
                maxLength="50"
                value={form.name}
                onChange={(event) =>
                  setForm({
                    ...form,
                    name: event.target.value,
                  })
                }
              />
            </label>
          )}

          <label>
            Email address
            <input
              autoComplete="email"
              type="email"
              required
              value={form.email}
              onChange={(event) =>
                setForm({
                  ...form,
                  email: event.target.value,
                })
              }
            />
          </label>

          <label>
            Password
            <input
              autoComplete={
                isLogin
                  ? "current-password"
                  : "new-password"
              }
              type="password"
              required
              minLength={isLogin ? undefined : 8}
              value={form.password}
              onChange={(event) =>
                setForm({
                  ...form,
                  password: event.target.value,
                })
              }
            />
          </label>

          {isLogin && (
            <AppLink
              className="forgot-link"
              to="/forgot-password"
            >
              Forgot password?
            </AppLink>
          )}

          <button
            className="primary-action full-width"
            disabled={busy}
          >
            {busy
              ? "Please wait…"
              : isLogin
                ? "Sign in"
                : "Create your account"}{" "}
            <b>↗</b>
          </button>
        </form>

        {isLogin ? (
          <p className="auth-switch">
            New around here?{" "}
            <AppLink to="/register">
              Create an account
            </AppLink>
          </p>
        ) : (
          <p className="auth-switch">
            Already have an account?{" "}
            <AppLink to="/login">Sign in</AppLink>
          </p>
        )}

        {isLogin && !isAdmin && (
          <AppLink
            className="admin-signin-link"
            to="/admin/login"
          >
            <span className="admin-signin-chevron" aria-hidden="true">›</span>
            Restaurant Admin Sign In
          </AppLink>
        )}

        {isLogin && isAdmin && (
          <AppLink className="admin-signin-link" to="/login">
            <span className="admin-signin-chevron" aria-hidden="true">›</span>
            Customer Sign In
          </AppLink>
        )}
      </div>
    </div>
  );
}

export function VerifyEmailPage() {
  const query = useQuery();
  const token = query.get("token");
  const [state, setState] = useState({
    loading: Boolean(token),
    message: "",
    error: "",
  });
  const [email, setEmail] = useState(
    query.get("email") || "",
  );
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!token) return;
    let live = true;
    apiRequest(
      `/auth/verify-email?token=${encodeURIComponent(token)}`,
      { auth: false },
    )
      .then((payload) => {
        if (live)
          setState({
            loading: false,
            message: payload.message,
            error: "",
          });
      })
      .catch((error) => {
        if (live)
          setState({
            loading: false,
            message: "",
            error: error.message,
          });
      });
    return () => {
      live = false;
    };
  }, [token]);
  const resend = async (event) => {
    event.preventDefault();
    setBusy(true);
    setState({ loading: false, message: "", error: "" });
    try {
      const payload = await apiRequest(
        "/auth/resend-verification",
        { method: "POST", auth: false, body: { email } },
      );
      setState({
        loading: false,
        message: payload.message,
        error: "",
      });
    } catch (error) {
      setState({
        loading: false,
        message: "",
        error: error.message,
      });
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="narrow-page">
      <PageHeading
        eyebrow="EMAIL VERIFICATION"
        title="A quick check-in."
        copy="Verify your email to finish setting up your account."
      />
      {state.loading ? (
        <Loading label="Verifying your email…" />
      ) : state.message ? (
        <Notice tone="success">
          {state.message}{" "}
          <AppLink to="/login">Sign in</AppLink>
        </Notice>
      ) : (
        state.error && (
          <Notice tone="error">{state.error}</Notice>
        )
      )}
      <form className="simple-form" onSubmit={resend}>
        <h2>Need another link?</h2>
        <label>
          Email address
          <input
            required
            type="email"
            value={email}
            onChange={(event) =>
              setEmail(event.target.value)
            }
          />
        </label>
        <button className="primary-action" disabled={busy}>
          {busy ? "Sending…" : "Resend verification email"}{" "}
          <b>↗</b>
        </button>
      </form>
    </section>
  );
}

export function ForgotPasswordPage({ reset = false }) {
  const query = useQuery();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const { logout } = useAuth();
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const payload = reset
        ? await apiRequest("/auth/reset-password", {
            method: "POST",
            auth: false,
            body: {
              token: query.get("token") || "",
              password,
            },
          })
        : await apiRequest("/auth/forgot-password", {
            method: "POST",
            auth: false,
            body: { email },
          });
      if (reset) await logout();
      setMessage(payload.message);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="narrow-page">
      <PageHeading
        eyebrow="ACCOUNT HELP"
        title={
          reset
            ? "Choose a new password."
            : "Let’s get you back in."
        }
        copy={
          reset
            ? "Use a password with at least eight characters."
            : "We’ll send a password reset link if the account exists."
        }
      />
      {error && <Notice tone="error">{error}</Notice>}
      {message && (
        <Notice tone="success">
          {message}{" "}
          {reset && <AppLink to="/login">Sign in</AppLink>}
        </Notice>
      )}
      <form className="simple-form" onSubmit={submit}>
        {reset ? (
          <label>
            New password
            <input
              required
              minLength="8"
              type="password"
              value={password}
              onChange={(event) =>
                setPassword(event.target.value)
              }
            />
          </label>
        ) : (
          <label>
            Email address
            <input
              required
              type="email"
              value={email}
              onChange={(event) =>
                setEmail(event.target.value)
              }
            />
          </label>
        )}
        <button className="primary-action" disabled={busy}>
          {busy
            ? "Please wait…"
            : reset
              ? "Reset password"
              : "Send reset link"}{" "}
          <b>↗</b>
        </button>
      </form>
    </section>
  );
}
