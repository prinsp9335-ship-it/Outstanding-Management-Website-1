
/* ==========================================
   OUTLET ROUTE – FINAL OPTIMIZED VERSION
   8-DIRECTION SMART LABEL PLACEMENT
   FIXED START: 28.432970, 77.079961
========================================== */

const SHEET_ID = "1u7RN-0d34sy01gXlJjc16C-ZTOdsQPj94X9NXSWabqo";
const SHEET_TAB = "location";

const START_LOCATION = {
    lat: 28.432970,
    lng: 77.079961
};

const CACHE_KEY = "outlet_route_cache_v3";
const CACHE_TIME = 6 * 60 * 60 * 1000;

let outlets = [];
let outletLookup = new Map();
let allOutletData = [];

let map;
let markerLayer;
let routeLayer = null;

let currentLocation = null;
let sheetPromise = null;
let searchTimer = null;
let searchToken = 0;
let routeToken = 0;
let lastSearch = "";

let outletMarkers = [];
let labelFrame = null;

// ==========================================
// MAP INITIALIZATION
// ==========================================

map = L.map("map", {
    preferCanvas: true,
    zoomControl: true
}).setView([START_LOCATION.lat, START_LOCATION.lng], 12);

L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: "&copy; OpenStreetMap",
    updateWhenIdle: true,
    keepBuffer: 3
}).addTo(map);

markerLayer = L.layerGroup().addTo(map);

// ==========================================
// COMMON FUNCTIONS
// ==========================================

function setStatus(message) {
    document.getElementById("status").textContent = message;
}

function safe(value) {
    return String(value ?? "").replace(/[&<>"']/g, c => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    }[c]));
}

function parseIds() {
    return [...new Set(
        document.getElementById("ids").value
            .split(/[\s,;]+/)
            .map(x => x.trim())
            .filter(Boolean)
    )];
}

function distance(a, b) {
    const R = 6371;
    const rad = x => x * Math.PI / 180;

    const dLat = rad(b.lat - a.lat);
    const dLng = rad(b.lng - a.lng);

    const x =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(rad(a.lat)) *
        Math.cos(rad(b.lat)) *
        Math.sin(dLng / 2) ** 2;

    return 2 * R * Math.atan2(
        Math.sqrt(x),
        Math.sqrt(1 - x)
    );
}

// ==========================================
// GOOGLE SHEET CACHE
// ==========================================

function buildLookup(data) {
    allOutletData = data || [];
    outletLookup = new Map();

    allOutletData.forEach(row => {
        const id = String(row["Outlet Id"] ?? "").trim();
        if (id) outletLookup.set(id, row);
    });
}

function loadCache() {
    try {
        const cached = JSON.parse(
            localStorage.getItem(CACHE_KEY) || "null"
        );

        if (!cached || !Array.isArray(cached.data)) return false;

        buildLookup(cached.data);
        return Date.now() - cached.savedAt < CACHE_TIME;

    } catch (e) {
        return false;
    }
}

async function fetchSheet() {
    const url =
        `https://opensheet.elk.sh/${SHEET_ID}/${encodeURIComponent(SHEET_TAB)}`;

    const response = await fetch(url);

    if (!response.ok) {
        throw new Error("Google Sheet data load nahi hua.");
    }

    const data = await response.json();

    if (!Array.isArray(data)) {
        throw new Error("Google Sheet data format galat hai.");
    }

    buildLookup(data);

    try {
        localStorage.setItem(
            CACHE_KEY,
            JSON.stringify({
                savedAt: Date.now(),
                data
            })
        );
    } catch (e) {
        console.warn("Browser cache save nahi hua.");
    }

    return data;
}

function refreshSheetInBackground() {
    if (sheetPromise) return sheetPromise;

    sheetPromise = fetchSheet()
        .catch(error => {
            console.warn("Background refresh:", error);
        })
        .finally(() => {
            sheetPromise = null;
        });

    return sheetPromise;
}

async function ensureSheet() {
    if (allOutletData.length) return allOutletData;

    const fresh = loadCache();

    if (allOutletData.length) {
        if (!fresh) refreshSheetInBackground();
        return allOutletData;
    }

    return refreshSheetInBackground();
}

// ==========================================
// SECTION SWITCHING
// ==========================================

function showSection(sectionId, button) {
    document.querySelectorAll(".content-section")
        .forEach(section => section.classList.remove("active"));

    document.getElementById(sectionId).classList.add("active");

    document.querySelectorAll(".section-tab")
        .forEach(tab => tab.classList.remove("active"));

    button.classList.add("active");

    if (sectionId === "mapSection") {
        requestAnimationFrame(() => {
            map.invalidateSize(false);
            scheduleLabelPlacement();
        });
    }
}

// ==========================================
// FULL SCREEN MAP
// ==========================================

function toggleFullMap() {
    const section = document.getElementById("mapSection");
    const button = section.querySelector(".fullscreen-btn");

    const isFull = section.classList.toggle("map-fullscreen");

    document.body.classList.toggle("map-is-fullscreen", isFull);

    button.textContent = isFull
        ? "✕ Close Full Screen"
        : "⛶ Full Screen";

    requestAnimationFrame(() => {
        map.invalidateSize(false);
        scheduleLabelPlacement();
    });
}

// ==========================================
// OPTIONAL GPS
// ==========================================

function getPosition() {
    return new Promise((resolve, reject) => {
        if (!navigator.geolocation) {
            reject(new Error("GPS available nahi hai."));
            return;
        }

        navigator.geolocation.getCurrentPosition(
            position => resolve({
                lat: position.coords.latitude,
                lng: position.coords.longitude
            }),
            error => reject(new Error(
                error.code === 1
                    ? "Location permission allow karein."
                    : "Current location nahi mil paayi."
            )),
            {
                enableHighAccuracy: false,
                timeout: 7000,
                maximumAge: 60000
            }
        );
    });
}

async function locateMe() {
    setStatus("GPS location search ho rahi hai...");

    try {
        currentLocation = await getPosition();

        document.getElementById("gpsLabel").textContent =
            "GPS connected";

        drawMap();

        map.setView(
            [currentLocation.lat, currentLocation.lng],
            15
        );

        setStatus(
            "GPS connected. Delivery starting point fixed rahega."
        );

    } catch (e) {
        setStatus(e.message);
    }
}

// ==========================================
// OUTLET DATA CONVERSION
// ==========================================

function makeOutlet(row, id) {
    const lat = Number(row.Latitude);
    const lng = Number(row.Longitude);

    if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        Math.abs(lat) > 90 ||
        Math.abs(lng) > 180
    ) {
        return null;
    }

    return {
        id,
        name: String(row["Outlet Name"] || "Unnamed Outlet"),
        address: String(row.Address || ""),
        lat,
        lng,
        link: String(row.Location || ""),
        done: false,
        skipped: false,
        legKm: 0
    };
}

// ==========================================
// FAST OUTLET SEARCH
// ==========================================

async function loadOutlets() {
    const ids = parseIds();
    const btn = document.getElementById("findBtn");

    if (!ids.length) {
        setStatus("Pehle Outlet IDs enter karein.");
        return;
    }

    const myToken = ++searchToken;
    const signature = ids.join(",");

    lastSearch = signature;

    btn.disabled = true;
    btn.textContent = "Searching...";
    setStatus("Outlet search ho raha hai...");

    try {
        await ensureSheet();

        if (myToken !== searchToken) return;
        if (signature !== parseIds().join(",")) return;

        const found = [];
        const missing = [];

        for (const id of ids) {
            const row = outletLookup.get(id);

            if (!row) {
                missing.push(id);
                continue;
            }

            const outlet = makeOutlet(row, id);

            if (outlet) found.push(outlet);
            else missing.push(id);
        }

        if (!found.length) {
            throw new Error(
                "Valid outlets nahi mile. Sheet mein Latitude aur Longitude check karein."
            );
        }

        outlets = nearestOrder(found, START_LOCATION);

        render();
        drawMap();

        let message = `${outlets.length} outlets mil gaye.`;
        message += " Fixed starting point: 28.432970, 77.079961.";

        if (missing.length) {
            message += ` Not found/invalid: ${missing.join(", ")}`;
        }

        setStatus(message);

    } catch (error) {
        if (myToken === searchToken) {
            setStatus(error.message || "Search error.");
        }

    } finally {
        if (myToken === searchToken) {
            btn.disabled = false;
            btn.textContent = "Find Outlets & Show Map";
        }
    }
}

// ==========================================
// AUTO SEARCH ON TYPING
// ==========================================

document.getElementById("ids").addEventListener("input", () => {
    clearTimeout(searchTimer);

    const ids = parseIds();
    if (!ids.length) return;

    searchTimer = setTimeout(() => {
        const signature = parseIds().join(",");

        if (signature && signature !== lastSearch) {
            loadOutlets();
        }
    }, 450);
});

// ==========================================
// NEAREST OUTLET ORDER
// ==========================================

function nearestOrder(items, start = START_LOCATION) {
    const pool = [...items];
    const ordered = [];

    let current = start;

    while (pool.length) {
        let bestIndex = 0;
        let bestDistance = Infinity;

        for (let i = 0; i < pool.length; i++) {
            const d = distance(current, pool[i]);

            if (d < bestDistance) {
                bestDistance = d;
                bestIndex = i;
            }
        }

        const next = pool.splice(bestIndex, 1)[0];

        next.legKm = bestDistance;
        ordered.push(next);
        current = next;
    }

    return ordered;
}

// ==========================================
// ROAD ROUTE OPTIMIZATION
// ==========================================

async function reorderRoute() {
    if (!outlets.length) {
        setStatus("Pehle outlets load karein.");
        return;
    }

    if (outlets.length > 20) {
        setStatus(
            "Road optimization maximum 20 outlets ke liye available hai. Nearest-distance order use karein."
        );
        return;
    }

    const token = ++routeToken;

    setStatus(
        "Fixed starting point se road route optimize ho raha hai..."
    );

    try {
        const coords = [
            `${START_LOCATION.lng},${START_LOCATION.lat}`,
            ...outlets.map(o => `${o.lng},${o.lat}`)
        ].join(";");

        const url =
            `https://router.project-osrm.org/trip/v1/driving/${coords}` +
            "?source=first&destination=last&roundtrip=false&overview=full&geometries=geojson&steps=false";

        const response = await fetch(url);

        if (!response.ok) throw new Error("Route server error.");

        const json = await response.json();

        if (token !== routeToken) return;

        if (
            json.code !== "Ok" ||
            !json.waypoints ||
            !json.trips?.[0]
        ) {
            throw new Error("Road route unavailable.");
        }

        const sorted = json.waypoints
            .slice(1)
            .map((w, i) => ({
                outlet: outlets[i],
                order: w.waypoint_index
            }))
            .sort((a, b) => a.order - b.order)
            .map(x => x.outlet);

        outlets = sorted;

        let previous = START_LOCATION;

        outlets.forEach(o => {
            o.legKm = distance(previous, o);
            previous = o;
        });

        render();
        drawMap(json.trips[0].geometry);

        setStatus(
            "Road route ready. Starting point fixed hai. Traffic ke hisaab se actual time badal sakta hai."
        );

    } catch (error) {
        if (token !== routeToken) return;

        outlets = nearestOrder(outlets, START_LOCATION);

        render();
        drawMap();

        setStatus(
            "Road optimizer unavailable. Nearest-distance route dikhaya gaya hai."
        );
    }
}

// ==========================================
// NEXT OUTLET INDEX
// ==========================================

function nextIndex() {
    return outlets.findIndex(
        o => !o.done && !o.skipped
    );
}

// ==========================================
// OUTLET MARKER
// ==========================================

function makePin(o, index) {
    const state = o.done
        ? "done"
        : (index === nextIndex() ? "active" : "");

    const numberColor = o.done
        ? "#16a36a"
        : (state === "active" ? "#e67e22" : "#183b65");

    return L.divIcon({
        className: "outlet-marker-icon",

        html: `
            <div class="outlet-marker-wrap" style="
                position:relative;
                width:1px;
                height:1px;
                overflow:visible;
                pointer-events:none;
            ">
                <span class="pin-number" style="
                    position:absolute;
                    left:0;
                    top:0;
                    transform:translate(-50%,-50%);
                    display:flex;
                    align-items:center;
                    justify-content:center;
                    width:25px;
                    height:25px;
                    border-radius:50%;
                    background:${numberColor};
                    color:#ffffff;
                    border:2px solid #ffffff;
                    box-shadow:0 1px 5px rgba(0,0,0,.55);
                    font-size:11px;
                    font-weight:800;
                    line-height:1;
                    box-sizing:border-box;
                    z-index:3;
                ">${index + 1}</span>

                <span class="pin-name"
                    title="${safe(o.name)}"
                    style="
                        position:absolute;
                        left:18px;
                        top:0;
                        transform:translateY(-50%);
                        display:inline-block;
                        background:rgba(255,255,255,.97);
                        color:#142338;
                        border:1px solid #183b65;
                        border-radius:4px;
                        padding:3px 5px;
                        font-size:10px;
                        font-weight:700;
                        line-height:13px;
                        white-space:nowrap;
                        box-shadow:0 1px 3px rgba(0,0,0,.3);
                        max-width:150px;
                        overflow:hidden;
                        text-overflow:ellipsis;
                        box-sizing:border-box;
                        z-index:4;
                        pointer-events:auto;
                    "
                >${safe(o.name)}</span>
            </div>
        `,
        iconSize: [1, 1],
        iconAnchor: [0, 0]
    });
}

// ==========================================
// SMART LABEL PLACEMENT
// 8 DIRECTIONS + COLLISION CHECK
// ==========================================

function placeOutletNames() {
    if (!map || !outletMarkers.length) return;

    const placed = [];
    const mapSize = map.getSize();

    const directions = [
        { name: "right", x: 1, y: 0 },
        { name: "left", x: -1, y: 0 },
        { name: "top", x: 0, y: -1 },
        { name: "bottom", x: 0, y: 1 },
        { name: "top-right", x: 1, y: -1 },
        { name: "top-left", x: -1, y: -1 },
        { name: "bottom-right", x: 1, y: 1 },
        { name: "bottom-left", x: -1, y: 1 }
    ];

    const gap = 6;
    const pointRadius = 17;

    // Nearby markers are handled first.
    const markerData = outletMarkers
        .map((marker, index) => {
            const element = marker.getElement();
            if (!element) return null;

            const label = element.querySelector(".pin-name");
            if (!label) return null;

            const point = map.latLngToContainerPoint(
                marker.getLatLng()
            );

            return {
                marker,
                label,
                point,
                index,
                width: label.offsetWidth,
                height: label.offsetHeight
            };
        })
        .filter(Boolean);

    // Put longer labels first to give them more placement space.
    markerData.sort((a, b) => {
        const areaA = a.width * a.height;
        const areaB = b.width * b.height;
        return areaB - areaA;
    });

    markerData.forEach(item => {
        const {
            label,
            point,
            width,
            height
        } = item;

        let best = null;

        directions.forEach(direction => {
            let left;
            let top;

            if (direction.x === 1) {
                left = point.x + pointRadius + gap;
            } else if (direction.x === -1) {
                left = point.x - pointRadius - gap - width;
            } else {
                left = point.x - width / 2;
            }

            if (direction.y === 1) {
                top = point.y + pointRadius + gap;
            } else if (direction.y === -1) {
                top = point.y - pointRadius - gap - height;
            } else {
                top = point.y - height / 2;
            }

            const rect = {
                left,
                top,
                right: left + width,
                bottom: top + height
            };

            let overlapArea = 0;

            placed.forEach(other => {
                const overlapX = Math.max(
                    0,
                    Math.min(rect.right, other.right) -
                    Math.max(rect.left, other.left)
                );

                const overlapY = Math.max(
                    0,
                    Math.min(rect.bottom, other.bottom) -
                    Math.max(rect.top, other.top)
                );

                overlapArea += overlapX * overlapY;
            });

            // Avoid placing labels outside the visible map.
            const outside =
                Math.max(0, -rect.left) +
                Math.max(0, rect.right - mapSize.x) +
                Math.max(0, -rect.top) +
                Math.max(0, rect.bottom - mapSize.y);

            // Prefer labels close to their own marker.
            const centerDistance = Math.hypot(
                rect.left + width / 2 - point.x,
                rect.top + height / 2 - point.y
            );

            const score =
                overlapArea * 10000 +
                outside * 1000 +
                centerDistance;

            if (!best || score < best.score) {
                best = {
                    rect,
                    score,
                    direction: direction.name
                };
            }
        });

        if (!best) return;

        placed.push(best.rect);

        // Position label relative to its own marker.
        label.style.left =
            `${best.rect.left - point.x}px`;

        label.style.top =
            `${best.rect.top - point.y}px`;

        label.style.transform = "none";
        label.dataset.position = best.direction;
    });
}

function scheduleLabelPlacement() {
    if (labelFrame) {
        cancelAnimationFrame(labelFrame);
    }

    labelFrame = requestAnimationFrame(() => {
        labelFrame = null;
        placeOutletNames();
    });
}

// Recalculate after map movement and zoom.
map.on("zoomend moveend", scheduleLabelPlacement);

window.addEventListener("resize", scheduleLabelPlacement);

// ==========================================
// DRAW MAP
// ==========================================

function drawMap(roadGeometry = null) {
    markerLayer.clearLayers();
    outletMarkers = [];

    if (routeLayer) {
        map.removeLayer(routeLayer);
        routeLayer = null;
    }

    // FIXED STARTING POINT

    L.marker(
        [START_LOCATION.lat, START_LOCATION.lng],
        {
            icon: L.divIcon({
                className: "",
                html: `
                    <div class="you-pin"
                         style="
                            background:#16a36a;
                            width:16px;
                            height:16px;
                            border:3px solid #ffffff;
                            border-radius:50%;
                            box-shadow:0 1px 5px rgba(0,0,0,.5);
                         ">
                    </div>
                `,
                iconSize: [22, 22],
                iconAnchor: [11, 11]
            })
        }
    )
        .addTo(markerLayer)
        .bindPopup("Fixed Delivery Starting Point");

    // OPTIONAL CURRENT GPS MARKER

    if (currentLocation) {
        L.marker(
            [currentLocation.lat, currentLocation.lng],
            {
                icon: L.divIcon({
                    className: "",
                    html: `
                        <div class="you-pin"
                             style="
                                background:#2478e8;
                                width:16px;
                                height:16px;
                                border:3px solid #ffffff;
                                border-radius:50%;
                                box-shadow:0 1px 5px rgba(0,0,0,.5);
                             ">
                        </div>
                    `,
                    iconSize: [22, 22],
                    iconAnchor: [11, 11]
                })
            }
        )
            .addTo(markerLayer)
            .bindPopup("Your Current Location");
    }

    const coords = [];

    outlets.forEach((o, i) => {
        const marker = L.marker(
            [o.lat, o.lng],
            {
                icon: makePin(o, i),
                keyboard: true,
                riseOnHover: true,
                zIndexOffset: 1000 - i
            }
        ).addTo(markerLayer);

        outletMarkers.push(marker);

        marker.bindPopup(`
            <b>${i + 1}. ${safe(o.name)}</b>
            <br>Outlet ID: ${safe(o.id)}
            <br>${safe(o.address)}
            <br>
            <button onclick="navigateTo('${safe(o.id)}')">
                Navigate
            </button>
        `);

        coords.push([o.lat, o.lng]);
    });

    // ROAD GEOMETRY

    if (roadGeometry?.coordinates) {
        routeLayer = L.geoJSON(roadGeometry, {
            style: {
                color: "#1769e0",
                weight: 5,
                opacity: 0.8
            }
        }).addTo(map);

    } else {
        const line = [
            [START_LOCATION.lat, START_LOCATION.lng],
            ...coords
        ];

        if (line.length > 1) {
            routeLayer = L.polyline(line, {
                color: "#1769e0",
                weight: 4,
                dashArray: "8 7",
                opacity: 0.8
            }).addTo(map);
        }
    }

    // MAP ZOOM

    const bounds = [
        [START_LOCATION.lat, START_LOCATION.lng],
        ...coords
    ];

    if (bounds.length > 1) {
        map.fitBounds(bounds, {
            padding: [35, 35],
            maxZoom: 15
        });

    } else {
        map.setView(
            [START_LOCATION.lat, START_LOCATION.lng],
            13
        );
    }

    requestAnimationFrame(() => {
        map.invalidateSize(false);
        scheduleLabelPlacement();
    });
}

// ==========================================
// DELIVERY LIST
// ==========================================

function render() {
    const list = document.getElementById("stopList");

    list.innerHTML = "";

    outlets.forEach((o, i) => {
        const div = document.createElement("div");

        div.className =
            "stop" +
            (o.done ? " done" : "") +
            (o.skipped ? " skipped" : "");

        div.innerHTML = `
            <div class="stop-no">
                ${o.done ? "✓" : i + 1}
            </div>

            <div class="stop-main">
                <div class="stop-name">
                    ${safe(o.name)}
                </div>

                <div class="stop-meta">
                    ID: ${safe(o.id)}
                    <br>
                    ${safe(o.address || "Address not available")}
                    <br>
                    ${Number(o.legKm || 0).toFixed(1)} km approx.
                </div>

                <span class="tag">
                    ${
                        o.done ? "DELIVERED" :
                        o.skipped ? "SKIPPED" :
                        i === nextIndex() ? "NEXT STOP" :
                        "PENDING"
                    }
                </span>
            </div>

            <div class="stop-actions">
                <button class="secondary"
                    onclick="navigateTo('${safe(o.id)}')">
                    Go
                </button>

                <button class="${o.done ? "warning" : "success"}"
                    onclick="toggleDone('${safe(o.id)}')">
                    ${o.done ? "Undo" : "Delivered"}
                </button>

                <button class="danger"
                    onclick="skipStop('${safe(o.id)}')">
                    Skip
                </button>
            </div>
        `;

        list.appendChild(div);
    });

    const done = outlets.filter(o => o.done).length;

    const pending = outlets.filter(
        o => !o.done && !o.skipped
    ).length;

    document.getElementById("totalCount").textContent =
        outlets.length;

    document.getElementById("doneCount").textContent =
        done;

    document.getElementById("pendingCount").textContent =
        pending;

    const ni = nextIndex();

    document.getElementById("nextInfo").textContent =
        ni < 0
            ? (outlets.length
                ? "All outlets processed."
                : "No route loaded.")
            : `Next: ${outlets[ni].name} (ID ${outlets[ni].id})`;
}

// ==========================================
// DELIVERED / UNDO
// ==========================================

function toggleDone(id) {
    const o = outlets.find(x => x.id === id);

    if (!o) return;

    o.done = !o.done;

    if (o.done) {
        o.skipped = false;
    }

    render();
    drawMap();
}

// ==========================================
// SKIP OUTLET
// ==========================================

function skipStop(id) {
    const o = outlets.find(x => x.id === id);

    if (!o) return;

    o.skipped = !o.skipped;

    if (o.skipped) {
        o.done = false;
    }

    render();
    drawMap();
}

// ==========================================
// GOOGLE MAPS NAVIGATION
// ==========================================

function navigateTo(id) {
    const o = outlets.find(x => x.id === id);

    if (!o) return;

    const url =
        `https://www.google.com/maps/dir/?api=1` +
        `&origin=${START_LOCATION.lat},${START_LOCATION.lng}` +
        `&destination=${o.lat},${o.lng}` +
        `&travelmode=driving`;

    window.open(url, "_blank");
}

// ==========================================
// NEXT OUTLET
// ==========================================

function openNext() {
    const i = nextIndex();

    if (i < 0) {
        setStatus("Koi pending outlet nahi hai.");
        return;
    }

    navigateTo(outlets[i].id);
}

// ==========================================
// FULL ROUTE
// ==========================================

function openFullRoute() {
    const pending = outlets.filter(
        o => !o.done && !o.skipped
    );

    if (!pending.length) {
        setStatus("Koi pending outlet nahi hai.");
        return;
    }

    const destination = pending[pending.length - 1];

    const waypoints = pending
        .slice(0, -1)
        .map(o => `${o.lat},${o.lng}`)
        .join("|");

    let url =
        `https://www.google.com/maps/dir/?api=1` +
        `&origin=${START_LOCATION.lat},${START_LOCATION.lng}` +
        `&destination=${destination.lat},${destination.lng}` +
        `&travelmode=driving`;

    if (waypoints) {
        url += `&waypoints=${encodeURIComponent(waypoints)}`;
    }

    window.open(url, "_blank");
}

// ==========================================
// COPY ROUTE
// ==========================================

function copyRoute() {
    if (!outlets.length) {
        setStatus("Pehle outlets load karein.");
        return;
    }

    const pending = outlets.filter(
        o => !o.done && !o.skipped
    );

    if (!pending.length) {
        setStatus("Koi pending outlet nahi hai.");
        return;
    }

    let message = "📋 *ALL OUTLET DETAILS* 📋\n\n";

    let totalDistance = 0;
    let previous = START_LOCATION;

    pending.forEach((o, i) => {
        const km = distance(previous, o);
        totalDistance += km;

        const mapUrl =
            `https://www.google.com/maps?q=${o.lat},${o.lng}`;

        message +=
            `${i + 1}. *${o.name}*\n` +
            `🆔 ID: ${o.id}\n` +
            `📍 ${o.address || ""}\n` +
            `📏 Distance: ${km.toFixed(2)} KM approx.\n` +
            `🔗 ${mapUrl}\n` +
            `------------------\n\n`;

        previous = o;
    });

    message +=
        `📊 *TOTAL SUMMARY*\n` +
        `Starting Point: ${START_LOCATION.lat}, ${START_LOCATION.lng}\n` +
        `Total Outlets: ${pending.length}\n` +
        `Total Distance: ${totalDistance.toFixed(2)} KM approx.\n`;

    copyText(message);
}

function copyAllDetails() {
    copyRoute();
}

async function copyText(text) {
    try {
        if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(text);

        } else {
            const temp = document.createElement("textarea");

            temp.value = text;
            document.body.appendChild(temp);

            temp.select();
            document.execCommand("copy");

            temp.remove();
        }

        setStatus("Route details copied.");

    } catch (e) {
        setStatus("Copy nahi ho paya. HTTPS website use karein.");
    }
}

// ==========================================
// INITIAL STARTUP
// ==========================================

// GPS is NOT required for outlet search.

document.getElementById("gpsLabel").textContent =
    "GPS optional";

// Show fixed starting point immediately.
drawMap();

// Start loading Sheet data in the background.
ensureSheet().catch(error => {
    console.warn(error);

    setStatus(
        "Google Sheet load nahi hui. Internet check karein."
    );
});
