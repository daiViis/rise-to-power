class EuropeanMapGame {
    constructor() {
        this.canvas = null;
        this.context = null;
        this.width = 0;
        this.height = 0;
        this.projection = null;
        this.path = null;
        this.countries = [];
        this.countryData = new Map();
        this.hoveredCountry = null;
        this.selectedCountry = null;
        this.excludedCountries = ['Ukraine', 'Belarus', 'Russia', 'Russian Federation'];
        
        // Zoom functionality
        this.zoomScale = 1;
        this.zoomTransform = { x: 0, y: 0 };
        this.minZoom = 0.5;
        this.maxZoom = 20;  // Increased for better detail after selection
        this.zoomSensitivity = 0.1;
        
        // Pan functionality
        this.isPanning = false;
        this.lastPanPoint = { x: 0, y: 0 };
        
        // FPS tracking
        this.fpsCounter = 0;
        this.lastTime = performance.now();
        this.frameCount = 0;
        this.fpsUpdateInterval = 1000; // Update FPS every 1000ms for less overhead
        this.lastFpsUpdate = performance.now();
        
        // Performance optimization
        this.renderThrottleId = null;
        this.isRendering = false;
        this.needsRender = false;
        
        // Game state
        this.gameStarted = false;
        this.isZoomingToCountry = false;
        this.movementLocked = false;
        this.influencePoints = [];
        this.hoveredCity = null;
        
        this.init();
    }

    async init() {
        this.setupCanvas();
        this.setupProjection();
        
        try {
            await this.loadData();
            this.setupEventListeners();
            this.render();
            this.hideLoadingScreen();
            this.startFPSCounter();
        } catch (error) {
            this.showError('Failed to load map data: ' + error.message);
        }
    }

    setupCanvas() {
        this.canvas = document.getElementById('mapCanvas');
        this.context = this.canvas.getContext('2d');
        
        this.resizeCanvas();
        window.addEventListener('resize', () => this.resizeCanvas());
    }

    resizeCanvas() {
        this.width = window.innerWidth;
        this.height = window.innerHeight;
        
        // Use standard resolution for better performance
        const resolution = 1;
        
        this.canvas.width = this.width * resolution;
        this.canvas.height = this.height * resolution;
        this.canvas.style.width = this.width + 'px';
        this.canvas.style.height = this.height + 'px';
        
        this.context.scale(resolution, resolution);
        
        if (this.projection) {
            this.updateProjection();
            this.requestRender();
        }
    }

    setupProjection() {
        // Lambert Azimuthal Equal Area projection centered on Europe
        this.projection = d3.geoAzimuthalEqualArea()
            .rotate([-10, -52])  // Center on Europe
            .scale(1)
            .translate([0, 0]);
            
        this.path = d3.geoPath()
            .projection(this.projection)
            .context(this.context);
    }

    updateProjection() {
        if (this.countries.length > 0) {
            // Fit projection to European bounds
            const europeFeatures = {
                type: "FeatureCollection",
                features: this.countries.filter(d => this.isEuropeanCountry(d))
            };
            
            this.projection.fitSize([this.width * 0.9, this.height * 0.8], europeFeatures);
            this.projection.translate([this.width / 2, this.height / 2]);
        }
    }

    async loadData() {
        // Load country boundaries and metadata in parallel
        const [geoData, restCountriesData] = await Promise.all([
            this.loadGeoData(),
            this.loadRestCountriesData()
        ]);

        // Process and combine the data
        this.processCountryData(geoData, restCountriesData);
        this.updateProjection();
    }

    async loadGeoData() {
        // Using reliable CDN source for Natural Earth 50m countries
        try {
            const response = await fetch('https://cdn.jsdelivr.net/npm/world-atlas@2/countries-50m.json');
            if (!response.ok) {
                // Fallback to alternative source
                const fallbackResponse = await fetch('https://raw.githubusercontent.com/holtzy/D3-graph-gallery/master/DATA/world.geojson');
                if (!fallbackResponse.ok) throw new Error('Both primary and fallback geographic data sources failed');
                return await fallbackResponse.json();
            }
            
            const world = await response.json();
            return topojson.feature(world, world.objects.countries);
        } catch (error) {
            // Final fallback - use a simple Europe GeoJSON
            const europeResponse = await fetch('https://raw.githubusercontent.com/leakyMirror/map-of-europe/master/GeoJSON/europe.geojson');
            if (!europeResponse.ok) throw new Error('All geographic data sources failed');
            return await europeResponse.json();
        }
    }

    async loadRestCountriesData() {
        const response = await fetch('https://restcountries.com/v3.1/region/europe?fields=name,capital,population,currencies,languages,cca2,cca3');
        if (!response.ok) throw new Error('Failed to load countries data');
        
        return await response.json();
    }

    processCountryData(geoData, restCountriesData) {
        // Create a map for quick lookup of REST countries data
        const restDataMap = new Map();
        restCountriesData.forEach(country => {
            const name = country.name.common;
            restDataMap.set(name, country);
            // Also map by alternative names
            if (country.name.nativeName) {
                Object.values(country.name.nativeName).forEach(native => {
                    restDataMap.set(native.common, country);
                });
            }
        });

        // Filter for European countries and merge with REST data
        this.countries = geoData.features.filter(d => {
            return this.isEuropeanCountry(d);
        }).map(feature => {
            const countryName = this.getCountryName(feature);
            const restData = restDataMap.get(countryName) || this.findRestDataByAlternativeNames(countryName, restDataMap);
            
            return {
                ...feature,
                restData: restData,
                selectable: !this.excludedCountries.includes(countryName)
            };
        });

        console.log(`Loaded ${this.countries.length} European countries`);
    }

    findRestDataByAlternativeNames(countryName, restDataMap) {
        // Handle common name variations
        const nameVariations = {
            'Russian Federation': 'Russia',
            'United Kingdom': 'United Kingdom of Great Britain and Northern Ireland',
            'Czech Republic': 'Czechia',
            'Macedonia': 'North Macedonia',
            'Bosnia and Herzegovina': 'Bosnia and Herzegovina'
        };

        const altName = nameVariations[countryName];
        if (altName && restDataMap.has(altName)) {
            return restDataMap.get(altName);
        }

        return null;
    }

    isEuropeanCountry(feature) {
        const name = this.getCountryName(feature);
        
        // Define European countries (including transcontinental)
        const europeanCountries = [
            'Albania', 'Andorra', 'Austria', 'Belarus', 'Belgium', 'Bosnia and Herzegovina',
            'Bulgaria', 'Croatia', 'Cyprus', 'Czech Republic', 'Czechia', 'Denmark', 'Estonia',
            'Finland', 'France', 'Germany', 'Greece', 'Hungary', 'Iceland', 'Ireland',
            'Italy', 'Latvia', 'Liechtenstein', 'Lithuania', 'Luxembourg', 'Malta',
            'Moldova', 'Monaco', 'Montenegro', 'Netherlands', 'North Macedonia', 'Macedonia',
            'Norway', 'Poland', 'Portugal', 'Romania', 'Russia', 'Russian Federation', 'San Marino',
            'Serbia', 'Slovakia', 'Slovenia', 'Spain', 'Sweden', 'Switzerland', 'Ukraine',
            'United Kingdom', 'Vatican City'
        ];

        return europeanCountries.includes(name);
    }

    getCountryName(feature) {
        return feature.properties.NAME || feature.properties.name || feature.properties.NAME_EN || 'Unknown';
    }

    setupEventListeners() {
        this.canvas.addEventListener('mousemove', (e) => this.handleMouseMove(e));
        this.canvas.addEventListener('click', (e) => this.handleClick(e));
        this.canvas.addEventListener('mouseleave', () => this.handleMouseLeave());
        this.canvas.addEventListener('wheel', (e) => this.handleWheel(e));
        
        // Pan functionality with middle mouse button
        this.canvas.addEventListener('mousedown', (e) => this.handleMouseDown(e));
        this.canvas.addEventListener('mouseup', (e) => this.handleMouseUp(e));
        this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
        
        // Prevent default zoom on the page
        this.canvas.addEventListener('wheel', (e) => e.preventDefault());
    }

    handleMouseMove(event) {
        const rect = this.canvas.getBoundingClientRect();
        const x = event.clientX - rect.left;
        const y = event.clientY - rect.top;

        // Handle panning if middle mouse button is held and movement is not locked
        if (this.isPanning && !this.movementLocked) {
            const deltaX = x - this.lastPanPoint.x;
            const deltaY = y - this.lastPanPoint.y;
            
            this.zoomTransform.x += deltaX;
            this.zoomTransform.y += deltaY;
            
            this.lastPanPoint = { x, y };
            this.requestRender();
            return; // Don't process country hover while panning
        }

        const country = this.getCountryAtPoint(x, y);
        
        // Check for city hover if game has started (throttled for performance)
        if (this.gameStarted) {
            if (!this.cityHoverThrottle || Date.now() - this.cityHoverThrottle > 50) {
                const hoveredCity = this.getCityAtPoint(x, y);
                if (hoveredCity !== this.hoveredCity) {
                    this.hoveredCity = hoveredCity;
                    this.requestRender();
                }
                this.cityHoverThrottle = Date.now();
            }
            
            // Clear country hover state when game has started
            if (this.hoveredCountry !== null) {
                this.hoveredCountry = null;
                this.hideCountryInfo();
            }
        } else {
            // Only update country hover state if game hasn't started
            if (country !== this.hoveredCountry) {
                this.hoveredCountry = country;
                this.updateCountryInfo(country);
                this.requestRender();
            }
        }

        // Update cursor
        if (this.isPanning) {
            this.canvas.style.cursor = 'grabbing';
        } else if (this.gameStarted) {
            // Game mode - show pointer for cities
            this.canvas.style.cursor = this.hoveredCity ? 'pointer' : 'default';
        } else {
            // Selection mode - show pointer for selectable countries
            this.canvas.style.cursor = country && country.selectable ? 'pointer' : 'crosshair';
        }
    }

    handleWheel(event) {
        event.preventDefault();
        
        // Block zoom if movement is locked
        if (this.movementLocked) return;
        
        const rect = this.canvas.getBoundingClientRect();
        const mouseX = event.clientX - rect.left;
        const mouseY = event.clientY - rect.top;
        
        // Calculate zoom factor
        const zoomFactor = event.deltaY > 0 ? (1 - this.zoomSensitivity) : (1 + this.zoomSensitivity);
        const newZoomScale = Math.max(this.minZoom, Math.min(this.maxZoom, this.zoomScale * zoomFactor));
        
        if (newZoomScale !== this.zoomScale) {
            // Calculate the point under the mouse before zoom
            const worldX = (mouseX - this.zoomTransform.x) / this.zoomScale;
            const worldY = (mouseY - this.zoomTransform.y) / this.zoomScale;
            
            // Update zoom scale
            this.zoomScale = newZoomScale;
            
            // Adjust transform to keep the point under the mouse
            this.zoomTransform.x = mouseX - worldX * this.zoomScale;
            this.zoomTransform.y = mouseY - worldY * this.zoomScale;
            
            this.requestRender();
        }
    }

    handleMouseDown(event) {
        if (event.button === 1 && !this.movementLocked) { // Middle mouse button
            event.preventDefault();
            this.isPanning = true;
            
            const rect = this.canvas.getBoundingClientRect();
            this.lastPanPoint = {
                x: event.clientX - rect.left,
                y: event.clientY - rect.top
            };
            
            this.canvas.style.cursor = 'grabbing';
        }
    }

    handleMouseUp(event) {
        if (event.button === 1) { // Middle mouse button
            this.isPanning = false;
            this.canvas.style.cursor = 'crosshair';
        }
    }

    handleClick(event) {
        // Disable country selection if game has started
        if (this.gameStarted) return;
        
        if (this.hoveredCountry && this.hoveredCountry.selectable) {
            this.selectedCountry = this.hoveredCountry;
            this.onCountrySelected(this.hoveredCountry);
        }
    }

    handleMouseLeave() {
        this.hoveredCountry = null;
        this.isPanning = false; // Stop panning if mouse leaves canvas
        this.hideCountryInfo();
        this.requestRender();
    }

    getCountryAtPoint(x, y) {
        // Adjust for zoom transform
        const adjustedX = (x - this.zoomTransform.x) / this.zoomScale;
        const adjustedY = (y - this.zoomTransform.y) / this.zoomScale;
        
        // Use D3's projection invert to get coordinates
        const coords = this.projection.invert([adjustedX, adjustedY]);
        if (!coords) return null;

        // Find country containing the point
        for (const country of this.countries) {
            if (d3.geoContains(country, coords)) {
                return country;
            }
        }
        return null;
    }

    getCityAtPoint(x, y) {
        if (!this.gameStarted || this.influencePoints.length === 0) return null;
        
        for (const city of this.influencePoints) {
            const projected = this.projection([city.lng, city.lat]);
            if (!projected) continue;
            
            // Apply the same transform that's used in rendering
            const cityX = projected[0] * this.zoomScale + this.zoomTransform.x;
            const cityY = projected[1] * this.zoomScale + this.zoomTransform.y;
            
            const distance = Math.sqrt((x - cityX) ** 2 + (y - cityY) ** 2);
            
            // Check if mouse is within 15 pixels of city point (increased for easier targeting)
            if (distance <= 15) {
                return city;
            }
        }
        
        return null;
    }

    updateCountryInfo(country) {
        const infoEl = document.getElementById('countryInfo');
        const nameEl = document.getElementById('countryName');
        const detailsEl = document.getElementById('countryDetails');

        if (!country) {
            infoEl.style.display = 'none';
            return;
        }

        const name = this.getCountryName(country);
        const restData = country.restData;
        
        nameEl.textContent = name;
        
        let details = '';
        if (restData) {
            const capital = restData.capital?.[0] || 'N/A';
            const population = restData.population ? restData.population.toLocaleString() : 'N/A';
            const currency = restData.currencies ? Object.values(restData.currencies)[0]?.name || 'N/A' : 'N/A';
            
            details = `Capital: ${capital}<br>Population: ${population}<br>Currency: ${currency}`;
            
            if (!country.selectable) {
                details += '<br><span style="color: #ff6b6b;">Not available for selection</span>';
            }
        } else {
            details = 'Country information not available';
        }

        detailsEl.innerHTML = details;
        infoEl.style.display = 'block';
    }

    hideCountryInfo() {
        document.getElementById('countryInfo').style.display = 'none';
    }

    requestRender() {
        if (!this.isRendering && !this.renderThrottleId) {
            // Throttle rendering to max 60 FPS
            this.renderThrottleId = requestAnimationFrame(() => {
                this.render();
                this.renderThrottleId = null;
            });
        } else {
            this.needsRender = true;
        }
    }

    render() {
        this.isRendering = true;
        
        // Clear canvas
        this.context.clearRect(0, 0, this.width, this.height);
        
        // Set canvas background
        this.context.fillStyle = '#0f0f23';
        this.context.fillRect(0, 0, this.width, this.height);

        // Save context and apply zoom transform
        this.context.save();
        this.context.translate(this.zoomTransform.x, this.zoomTransform.y);
        this.context.scale(this.zoomScale, this.zoomScale);

        // Render countries with performance optimization
        this.renderCountriesOptimized();

        // Render selected country border and influence points on top
        if (this.gameStarted && this.selectedCountry) {
            this.renderSelectedCountryBorder();
            this.renderInfluencePoints();
        }

        // Restore context
        this.context.restore();
        
        // Update FPS counter
        this.updateFPS();
        
        this.isRendering = false;
        
        // If another render was requested while rendering, schedule it
        if (this.needsRender) {
            this.needsRender = false;
            this.requestRender();
        }
    }

    renderCountriesOptimized() {
        // If game started and zoomed in, use aggressive culling
        if (this.gameStarted && this.zoomScale > 3) {
            // Very tight culling when zoomed in
            const margin = 50;
            const visibleLeft = (-this.zoomTransform.x - margin) / this.zoomScale;
            const visibleTop = (-this.zoomTransform.y - margin) / this.zoomScale;
            const visibleRight = (this.width - this.zoomTransform.x + margin) / this.zoomScale;
            const visibleBottom = (this.height - this.zoomTransform.y + margin) / this.zoomScale;

            this.countries.forEach(country => {
                if (this.isCountryPotentiallyVisible(country, visibleLeft, visibleTop, visibleRight, visibleBottom)) {
                    this.renderCountry(country);
                }
            });
        } else {
            // Render all countries when zoomed out or in selection mode
            this.countries.forEach(country => {
                this.renderCountry(country);
            });
        }
    }

    isCountryPotentiallyVisible(country, left, top, right, bottom) {
        // Cache bounds calculations for performance
        if (!country._boundsCache) {
            try {
                country._boundsCache = this.path.bounds(country);
            } catch (e) {
                country._boundsCache = null;
                return true;
            }
        }
        
        if (!country._boundsCache) return true;
        
        const [minX, minY] = country._boundsCache[0];
        const [maxX, maxY] = country._boundsCache[1];
        
        // Check if country bounds intersect with visible area
        return !(maxX < left || minX > right || maxY < top || minY > bottom);
    }

    renderCountry(country) {
        const isHovered = country === this.hoveredCountry;
        const isSelected = country === this.selectedCountry && this.gameStarted;
        const isSelectable = country.selectable;

        // Set colors based on state
        let fillColor = '#2c3e50';  // Default
        let strokeColor = '#34495e';
        let strokeWidth = 1;

        if (!isSelectable) {
            fillColor = '#1a1a1a';
            strokeColor = '#333333';
        } else if (isSelected) {
            // Selected country: light blue background, orange border
            fillColor = '#87ceeb';  // Light blue
            strokeColor = '#ff8c00';  // Orange
            strokeWidth = 1;
        } else if (isHovered) {
            fillColor = '#3498db';
            strokeColor = '#2980b9';
            strokeWidth = 2;
        } else if (this.gameStarted && country.restData) {
            // Other countries show flag background when game is started
            this.renderCountryWithFlag(country);
            return; // Skip default rendering
        } else if (this.gameStarted) {
            // Fallback for countries without restData - still try to render flag
            this.renderCountryWithFlagFallback(country);
            return;
        }

        // Draw country with solid color
        this.context.beginPath();
        this.path(country);
        
        this.context.fillStyle = fillColor;
        this.context.fill();
        
        this.context.strokeStyle = strokeColor;
        this.context.lineWidth = strokeWidth;
        this.context.stroke();
    }

    renderSelectedCountryBorder() {
        // Draw selected country border on top to ensure it's always visible
        this.context.beginPath();
        this.path(this.selectedCountry);
        
        this.context.strokeStyle = '#ff8c00';  // Orange
        this.context.lineWidth = 1;  // Thin border
        this.context.stroke();
    }

    renderCountryWithFlag(country) {
        const restData = country.restData;
        const countryName = restData?.name?.common || this.getCountryName(country);
        
        // Draw country path
        this.context.beginPath();
        this.path(country);
        
        // Create clipping mask for the country shape
        this.context.save();
        this.context.clip();
        
        // Get country bounds for flag positioning
        const bounds = this.path.bounds(country);
        const [[x0, y0], [x1, y1]] = bounds;
        
        // Create flag pattern using country name
        this.renderFlagPattern(countryName, x0, y0, x1 - x0, y1 - y0);
        
        this.context.restore();
        
        // Draw border
        this.context.beginPath();
        this.path(country);
        this.context.strokeStyle = '#34495e';
        this.context.lineWidth = 0.5;  // Thinner borders for non-selected countries
        this.context.stroke();
    }

    renderCountryWithFlagFallback(country) {
        const countryName = this.getCountryName(country);
        
        // Draw country path
        this.context.beginPath();
        this.path(country);
        
        // Create clipping mask for the country shape
        this.context.save();
        this.context.clip();
        
        // Get country bounds for flag positioning
        const bounds = this.path.bounds(country);
        const [[x0, y0], [x1, y1]] = bounds;
        
        // Create flag pattern using country name
        this.renderFlagPattern(countryName, x0, y0, x1 - x0, y1 - y0);
        
        this.context.restore();
        
        // Draw border
        this.context.beginPath();
        this.path(country);
        this.context.strokeStyle = '#34495e';
        this.context.lineWidth = 0.5;  // Thinner borders for non-selected countries
        this.context.stroke();
    }

    renderFlagPattern(countryName, x, y, width, height) {
        const flagColors = this.getFlagColors(countryName);
        
        // console.log(`Rendering flag for ${countryName}:`, flagColors); // Debug log disabled for performance
        
        // Only render detailed flags when zoomed in enough
        if (this.zoomScale < 2) {
            // Low zoom - use single color for performance
            this.context.globalAlpha = 0.7;
            this.context.fillStyle = flagColors[0];
            this.context.fillRect(x, y, width, height);
            this.context.globalAlpha = 1.0;
            return;
        }
        
        // Set transparency for flag colors
        this.context.globalAlpha = 0.7;  // 70% opacity (30% transparent)
        
        if (flagColors.length === 1) {
            // Single color flag
            this.context.fillStyle = flagColors[0];
            this.context.fillRect(x, y, width, height);
        } else if (flagColors.length === 2) {
            // Two-color flag (horizontal stripes)
            this.context.fillStyle = flagColors[0];
            this.context.fillRect(x, y, width, height / 2);
            this.context.fillStyle = flagColors[1];
            this.context.fillRect(x, y + height / 2, width, height / 2);
        } else if (flagColors.length >= 3) {
            // Three or more color flag (horizontal stripes)
            const stripeHeight = height / flagColors.length;
            flagColors.forEach((color, i) => {
                this.context.fillStyle = color;
                this.context.fillRect(x, y + i * stripeHeight, width, stripeHeight);
            });
        }
        
        // Reset transparency for other elements
        this.context.globalAlpha = 1.0;
    }

    getFlagColors(countryName) {
        // Simplified flag color mapping for European countries
        const flagColors = {
            'Germany': ['#000000', '#dd0000', '#ffce00'],
            'France': ['#0055a4', '#ffffff', '#ef4135'],
            'Italy': ['#009246', '#ffffff', '#ce2b37'],
            'Spain': ['#aa151b', '#f1bf00', '#aa151b'],
            'United Kingdom': ['#012169', '#ffffff', '#c8102e'],
            'Netherlands': ['#21468b', '#ffffff', '#ae1c28'],
            'Belgium': ['#000000', '#fdda24', '#ef3340'],
            'Poland': ['#ffffff', '#dc143c'],
            'Portugal': ['#046a38', '#da020e'],
            'Austria': ['#ed2939', '#ffffff', '#ed2939'],
            'Switzerland': ['#da020e', '#ffffff'],
            'Czech Republic': ['#d7141a', '#ffffff', '#11457e'],
            'Czechia': ['#d7141a', '#ffffff', '#11457e'],
            'Hungary': ['#ce2939', '#ffffff', '#477050'],
            'Sweden': ['#006aa7', '#fecc00'],
            'Norway': ['#ef2b2d', '#ffffff', '#002868'],
            'Denmark': ['#c60c30', '#ffffff'],
            'Finland': ['#003580', '#ffffff'],
            'Ireland': ['#169b62', '#ffffff', '#ff883e'],
            'Greece': ['#0d5eaf', '#ffffff'],
            'Croatia': ['#171796', '#ffffff', '#dd0000'],
            'Slovenia': ['#ffffff', '#0000ff', '#ff0000'],
            'Slovakia': ['#ffffff', '#0000ff', '#ff0000'],
            'Estonia': ['#0072ce', '#000000', '#ffffff'],
            'Latvia': ['#9e3039', '#ffffff', '#9e3039'],
            'Lithuania': ['#fdb913', '#006a44', '#c1272d'],
            'Romania': ['#002b7f', '#fcd116', '#ce1126'],
            'Bulgaria': ['#ffffff', '#00966e', '#d62612'],
            'Serbia': ['#c6363c', '#0c4076', '#ffffff'],
            'Montenegro': ['#c40308', '#d4af37'],
            'Albania': ['#e41e20', '#000000'],
            'North Macedonia': ['#d20000', '#ffe600'],
            'Macedonia': ['#d20000', '#ffe600'],
            'Bosnia and Herzegovina': ['#002395', '#fecb00', '#ffffff'],
            'Moldova': ['#0033a0', '#ffcc00', '#cc092f'],
            'Luxembourg': ['#ed2939', '#ffffff', '#00a1de'],
            'Malta': ['#ffffff', '#cf142b'],
            'Cyprus': ['#ffffff', '#d57800'],
            'Iceland': ['#003897', '#ffffff', '#dc1e35'],
            'Monaco': ['#ce1126', '#ffffff'],
            'San Marino': ['#ffffff', '#5eb6e4'],
            'Liechtenstein': ['#002b7f', '#ce1126'],
            'Andorra': ['#10069f', '#fedf00', '#d40c14'],
            'Vatican City': ['#ffdf00', '#ffffff'],
            'Russian Federation': ['#ffffff', '#0033a0', '#da020e'],
            'Russia': ['#ffffff', '#0033a0', '#da020e']
        };

        // console.log(`Looking up flag colors for: "${countryName}"`); // Debug log disabled for performance
        const colors = flagColors[countryName] || ['#8b4513']; // Brown fallback for visibility
        // console.log(`Found colors:`, colors); // Debug log disabled for performance
        return colors;
    }

    renderCountryDefault(country) {
        // Fallback rendering method
        this.context.beginPath();
        this.path(country);
        
        this.context.fillStyle = '#2c3e50';
        this.context.fill();
        
        this.context.strokeStyle = '#34495e';
        this.context.lineWidth = 0.5;  // Thinner borders for fallback rendering
        this.context.stroke();
    }

    onCountrySelected(country) {
        const countryName = this.getCountryName(country);
        console.log(`Country selected: ${countryName}`);
        
        this.showConfirmationModal(country);
    }

    showConfirmationModal(country) {
        const modal = document.getElementById('confirmationModal');
        const countryNameEl = document.getElementById('modalCountryName');
        const detailsEl = document.getElementById('modalDetails');
        const confirmBtn = document.getElementById('confirmBtn');
        const cancelBtn = document.getElementById('cancelBtn');
        
        const countryName = this.getCountryName(country);
        const restData = country.restData;
        
        // Set country name
        countryNameEl.textContent = countryName;
        
        // Build detailed information
        let detailsHTML = '';
        if (restData) {
            const capital = restData.capital?.[0] || 'N/A';
            const population = restData.population ? restData.population.toLocaleString() : 'N/A';
            const currency = restData.currencies ? Object.values(restData.currencies)[0]?.name || 'N/A' : 'N/A';
            const currencySymbol = restData.currencies ? Object.values(restData.currencies)[0]?.symbol || '' : '';
            const languages = restData.languages ? Object.values(restData.languages).join(', ') : 'N/A';
            
            detailsHTML = `
                <div class="modal-detail-row">
                    <span class="modal-detail-label">Capital:</span>
                    <span class="modal-detail-value">${capital}</span>
                </div>
                <div class="modal-detail-row">
                    <span class="modal-detail-label">Population:</span>
                    <span class="modal-detail-value">${population}</span>
                </div>
                <div class="modal-detail-row">
                    <span class="modal-detail-label">Currency:</span>
                    <span class="modal-detail-value">${currency} ${currencySymbol}</span>
                </div>
                <div class="modal-detail-row">
                    <span class="modal-detail-label">Languages:</span>
                    <span class="modal-detail-value">${languages}</span>
                </div>
            `;
        } else {
            detailsHTML = '<div class="modal-detail-row"><span class="modal-detail-value">Country information not available</span></div>';
        }
        
        detailsEl.innerHTML = detailsHTML;
        
        // Setup button event listeners
        const handleConfirm = () => {
            this.hideConfirmationModal();
            this.startGame(country);
            confirmBtn.removeEventListener('click', handleConfirm);
            cancelBtn.removeEventListener('click', handleCancel);
        };
        
        const handleCancel = () => {
            this.hideConfirmationModal();
            this.selectedCountry = null;
            this.requestRender();
            confirmBtn.removeEventListener('click', handleConfirm);
            cancelBtn.removeEventListener('click', handleCancel);
        };
        
        confirmBtn.addEventListener('click', handleConfirm);
        cancelBtn.addEventListener('click', handleCancel);
        
        // Show modal
        modal.classList.add('show');
    }

    hideConfirmationModal() {
        const modal = document.getElementById('confirmationModal');
        modal.classList.remove('show');
    }

    startGame(country) {
        const countryName = this.getCountryName(country);
        console.log(`Game starting with: ${countryName}`);
        
        // Set game state
        this.gameStarted = true;
        this.selectedCountry = country;
        
        // Improve canvas resolution for game mode
        this.resizeCanvas();
        
        // Load influence points and zoom to selected country
        this.loadInfluencePoints(country).then(() => {
            this.zoomToCountry(country).then(() => {
                this.lockMovement();
                
                // Hide country info panel since we're now focused on one country
                this.hideCountryInfo();
                
                // Here you would integrate with your game logic
                console.log(`Game started with ${countryName} - Political journey begins!`);
            });
        });
    }

    async zoomToCountry(country) {
        this.isZoomingToCountry = true;
        
        try {
            // Calculate the bounds of the selected country
            const bounds = this.path.bounds(country);
            const [[x0, y0], [x1, y1]] = bounds;
            
            // Calculate center point
            const centerX = (x0 + x1) / 2;
            const centerY = (y0 + y1) / 2;
            
            // Calculate scale to fit the country with much higher zoom
            const countryWidth = x1 - x0;
            const countryHeight = y1 - y0;
            const scale = Math.min(
                (this.width * 0.4) / countryWidth,  // Reduced from 0.6 to 0.4 for tighter fit
                (this.height * 0.4) / countryHeight
            );
            const targetScale = Math.min(this.maxZoom, Math.max(4, scale * 1.5));  // Increased minimum and added multiplier
            
            // Calculate target transform
            const targetTransform = {
                x: this.width / 2 - centerX * targetScale,
                y: this.height / 2 - centerY * targetScale
            };
            
            // Animate to target position
            await this.animateToTarget(targetScale, targetTransform);
            
        } catch (error) {
            console.error('Error zooming to country:', error);
        } finally {
            this.isZoomingToCountry = false;
        }
    }

    async animateToTarget(targetScale, targetTransform) {
        return new Promise(resolve => {
            const startTime = performance.now();
            const duration = 1500; // 1.5 seconds
            
            const startScale = this.zoomScale;
            const startTransform = { ...this.zoomTransform };
            
            const animate = (currentTime) => {
                const elapsed = currentTime - startTime;
                const progress = Math.min(elapsed / duration, 1);
                
                // Use easing function for smooth animation
                const eased = this.easeInOutCubic(progress);
                
                // Interpolate scale and transform
                this.zoomScale = startScale + (targetScale - startScale) * eased;
                this.zoomTransform.x = startTransform.x + (targetTransform.x - startTransform.x) * eased;
                this.zoomTransform.y = startTransform.y + (targetTransform.y - startTransform.y) * eased;
                
                this.requestRender();
                
                if (progress < 1) {
                    requestAnimationFrame(animate);
                } else {
                    resolve();
                }
            };
            
            requestAnimationFrame(animate);
        });
    }

    easeInOutCubic(t) {
        return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    }

    lockMovement() {
        this.movementLocked = true;
        this.isPanning = false;
        this.canvas.style.cursor = 'default';
        console.log('Movement locked - game mode active');
    }

    unlockMovement() {
        this.movementLocked = false;
        this.canvas.style.cursor = 'crosshair';
        console.log('Movement unlocked - selection mode active');
    }

    async loadInfluencePoints(country) {
        const countryName = this.getCountryName(country);
        const restData = country.restData;
        
        // Clear existing influence points
        this.influencePoints = [];
        
        try {
            // Get country's ISO code for city lookup
            const isoCode = restData?.cca2 || this.getCountryISOCode(countryName);
            
            if (isoCode) {
                const cities = await this.fetchCitiesForCountry(isoCode, countryName);
                this.influencePoints = cities;
                console.log(`Loaded ${cities.length} influence points for ${countryName}`);
            } else {
                // Fallback to manual city data
                this.influencePoints = this.getManualCityData(countryName);
                console.log(`Using manual city data for ${countryName}: ${this.influencePoints.length} cities`);
            }
        } catch (error) {
            console.error('Error loading cities:', error);
            // Use manual fallback data
            this.influencePoints = this.getManualCityData(countryName);
        }
    }

    async fetchCitiesForCountry(isoCode, countryName) {
        // Use a public API for city data - GeoNames (requires registration) or OpenStreetMap
        // For demo purposes, we'll use manual data as API calls might be restricted
        return this.getManualCityData(countryName);
    }

    getCountryISOCode(countryName) {
        const isoCodes = {
            'Germany': 'DE',
            'France': 'FR',
            'Italy': 'IT',
            'Spain': 'ES',
            'United Kingdom': 'GB',
            'Netherlands': 'NL',
            'Belgium': 'BE',
            'Poland': 'PL',
            'Portugal': 'PT',
            'Austria': 'AT',
            'Switzerland': 'CH',
            'Czech Republic': 'CZ',
            'Czechia': 'CZ',
            'Hungary': 'HU',
            'Sweden': 'SE',
            'Norway': 'NO',
            'Denmark': 'DK',
            'Finland': 'FI',
            'Ireland': 'IE',
            'Greece': 'GR',
            'Croatia': 'HR',
            'Slovenia': 'SI',
            'Slovakia': 'SK',
            'Estonia': 'EE',
            'Latvia': 'LV',
            'Lithuania': 'LT',
            'Romania': 'RO',
            'Bulgaria': 'BG',
            'Serbia': 'RS',
            'Montenegro': 'ME',
            'Albania': 'AL',
            'North Macedonia': 'MK',
            'Macedonia': 'MK',
            'Bosnia and Herzegovina': 'BA',
            'Moldova': 'MD',
            'Luxembourg': 'LU',
            'Malta': 'MT',
            'Cyprus': 'CY',
            'Iceland': 'IS'
        };
        
        return isoCodes[countryName];
    }

    getManualCityData(countryName) {
        const cityData = {
            'Germany': [
                { name: 'Berlin', lat: 52.5200, lng: 13.4050, population: 3669491 },
                { name: 'Hamburg', lat: 53.5511, lng: 9.9937, population: 1899160 },
                { name: 'Munich', lat: 48.1351, lng: 11.5820, population: 1472390 },
                { name: 'Cologne', lat: 50.9375, lng: 6.9603, population: 1085664 },
                { name: 'Frankfurt', lat: 50.1109, lng: 8.6821, population: 753056 },
                { name: 'Stuttgart', lat: 48.7758, lng: 9.1829, population: 634830 },
                { name: 'Düsseldorf', lat: 51.2277, lng: 6.7735, population: 619294 }
            ],
            'France': [
                { name: 'Paris', lat: 48.8566, lng: 2.3522, population: 2165423 },
                { name: 'Marseille', lat: 43.2965, lng: 5.3698, population: 870731 },
                { name: 'Lyon', lat: 45.7640, lng: 4.8357, population: 518635 },
                { name: 'Toulouse', lat: 43.6047, lng: 1.4442, population: 479553 },
                { name: 'Nice', lat: 43.7102, lng: 7.2620, population: 343304 },
                { name: 'Nantes', lat: 47.2184, lng: -1.5536, population: 314138 },
                { name: 'Montpellier', lat: 43.6110, lng: 3.8767, population: 285121 }
            ],
            'Italy': [
                { name: 'Rome', lat: 41.9028, lng: 12.4964, population: 2872800 },
                { name: 'Milan', lat: 45.4642, lng: 9.1900, population: 1396059 },
                { name: 'Naples', lat: 40.8518, lng: 14.2681, population: 967069 },
                { name: 'Turin', lat: 45.0703, lng: 7.6869, population: 870952 },
                { name: 'Palermo', lat: 38.1157, lng: 13.3613, population: 673735 },
                { name: 'Genoa', lat: 44.4056, lng: 8.9463, population: 580223 },
                { name: 'Bologna', lat: 44.4949, lng: 11.3426, population: 394463 }
            ],
            'Spain': [
                { name: 'Madrid', lat: 40.4168, lng: -3.7038, population: 3223334 },
                { name: 'Barcelona', lat: 41.3851, lng: 2.1734, population: 1620343 },
                { name: 'Valencia', lat: 39.4699, lng: -0.3763, population: 791413 },
                { name: 'Seville', lat: 37.3886, lng: -5.9823, population: 688711 },
                { name: 'Zaragoza', lat: 41.6488, lng: -0.8891, population: 674317 },
                { name: 'Málaga', lat: 36.7213, lng: -4.4214, population: 571026 },
                { name: 'Murcia', lat: 37.9922, lng: -1.1307, population: 447182 }
            ],
            'United Kingdom': [
                { name: 'London', lat: 51.5074, lng: -0.1278, population: 8982000 },
                { name: 'Birmingham', lat: 52.4862, lng: -1.8904, population: 1141816 },
                { name: 'Manchester', lat: 53.4808, lng: -2.2426, population: 547000 },
                { name: 'Glasgow', lat: 55.8642, lng: -4.2518, population: 635640 },
                { name: 'Liverpool', lat: 53.4084, lng: -2.9916, population: 498042 },
                { name: 'Edinburgh', lat: 55.9533, lng: -3.1883, population: 488050 },
                { name: 'Leeds', lat: 53.8008, lng: -1.5491, population: 474632 }
            ],
            'Poland': [
                { name: 'Warsaw', lat: 52.2297, lng: 21.0122, population: 1790658 },
                { name: 'Kraków', lat: 50.0647, lng: 19.9450, population: 779115 },
                { name: 'Wrocław', lat: 51.1079, lng: 17.0385, population: 643782 },
                { name: 'Poznań', lat: 52.4064, lng: 16.9252, population: 535602 },
                { name: 'Gdańsk', lat: 54.3520, lng: 18.6466, population: 470907 },
                { name: 'Szczecin', lat: 53.4285, lng: 14.5528, population: 401907 }
            ],
            'Netherlands': [
                { name: 'Amsterdam', lat: 52.3676, lng: 4.9041, population: 873338 },
                { name: 'Rotterdam', lat: 51.9244, lng: 4.4777, population: 651446 },
                { name: 'The Hague', lat: 52.0705, lng: 4.3007, population: 548320 },
                { name: 'Utrecht', lat: 52.0907, lng: 5.1214, population: 357694 },
                { name: 'Eindhoven', lat: 51.4416, lng: 5.4697, population: 234456 }
            ],
            'Belgium': [
                { name: 'Brussels', lat: 50.8503, lng: 4.3517, population: 1211035 },
                { name: 'Antwerp', lat: 51.2194, lng: 4.4025, population: 529247 },
                { name: 'Ghent', lat: 51.0500, lng: 3.7303, population: 262219 },
                { name: 'Charleroi', lat: 50.4108, lng: 4.4446, population: 201816 },
                { name: 'Bruges', lat: 51.2093, lng: 3.2247, population: 118284 }
            ],
            'Portugal': [
                { name: 'Lisbon', lat: 38.7223, lng: -9.1393, population: 548733 },
                { name: 'Porto', lat: 41.1579, lng: -8.6291, population: 237591 },
                { name: 'Vila Nova de Gaia', lat: 41.1239, lng: -8.6108, population: 302295 },
                { name: 'Amadora', lat: 38.7538, lng: -9.2306, population: 178858 },
                { name: 'Braga', lat: 41.5518, lng: -8.4229, population: 193333 }
            ],
            'Austria': [
                { name: 'Vienna', lat: 48.2082, lng: 16.3738, population: 1897491 },
                { name: 'Graz', lat: 47.0707, lng: 15.4395, population: 291890 },
                { name: 'Linz', lat: 48.3069, lng: 14.2858, population: 206595 },
                { name: 'Salzburg', lat: 47.8095, lng: 13.0550, population: 155021 },
                { name: 'Innsbruck', lat: 47.2692, lng: 11.4041, population: 132493 }
            ],
            'Switzerland': [
                { name: 'Zurich', lat: 47.3769, lng: 8.5417, population: 415367 },
                { name: 'Geneva', lat: 46.2044, lng: 6.1432, population: 201818 },
                { name: 'Basel', lat: 47.5596, lng: 7.5886, population: 177595 },
                { name: 'Lausanne', lat: 46.5197, lng: 6.6323, population: 139111 },
                { name: 'Bern', lat: 46.9481, lng: 7.4474, population: 133883 }
            ],
            'Czech Republic': [
                { name: 'Prague', lat: 50.0755, lng: 14.4378, population: 1324277 },
                { name: 'Brno', lat: 49.1951, lng: 16.6068, population: 379527 },
                { name: 'Ostrava', lat: 49.8209, lng: 18.2625, population: 287968 },
                { name: 'Plzen', lat: 49.7384, lng: 13.3736, population: 169033 },
                { name: 'Liberec', lat: 50.7663, lng: 15.0543, population: 104261 }
            ],
            'Czechia': [
                { name: 'Prague', lat: 50.0755, lng: 14.4378, population: 1324277 },
                { name: 'Brno', lat: 49.1951, lng: 16.6068, population: 379527 },
                { name: 'Ostrava', lat: 49.8209, lng: 18.2625, population: 287968 },
                { name: 'Plzen', lat: 49.7384, lng: 13.3736, population: 169033 },
                { name: 'Liberec', lat: 50.7663, lng: 15.0543, population: 104261 }
            ],
            'Hungary': [
                { name: 'Budapest', lat: 47.4979, lng: 19.0402, population: 1752286 },
                { name: 'Debrecen', lat: 47.5316, lng: 21.6273, population: 202214 },
                { name: 'Miskolc', lat: 48.1035, lng: 20.7784, population: 157177 },
                { name: 'Szeged', lat: 46.2530, lng: 20.1414, population: 161921 },
                { name: 'Pecs', lat: 46.0727, lng: 18.2330, population: 145347 }
            ],
            'Sweden': [
                { name: 'Stockholm', lat: 59.3293, lng: 18.0686, population: 975551 },
                { name: 'Gothenburg', lat: 57.7089, lng: 11.9746, population: 583056 },
                { name: 'Malmö', lat: 55.6061, lng: 13.0007, population: 347949 },
                { name: 'Uppsala', lat: 59.8586, lng: 17.6389, population: 230767 },
                { name: 'Västerås', lat: 59.6162, lng: 16.5528, population: 154049 }
            ],
            'Norway': [
                { name: 'Oslo', lat: 59.9139, lng: 10.7522, population: 697549 },
                { name: 'Bergen', lat: 60.3913, lng: 5.3221, population: 285911 },
                { name: 'Trondheim', lat: 63.4305, lng: 10.3951, population: 205332 },
                { name: 'Stavanger', lat: 58.9700, lng: 5.7331, population: 144699 },
                { name: 'Drammen', lat: 59.7434, lng: 10.2045, population: 101886 }
            ],
            'Denmark': [
                { name: 'Copenhagen', lat: 55.6761, lng: 12.5683, population: 644431 },
                { name: 'Aarhus', lat: 56.1629, lng: 10.2039, population: 285273 },
                { name: 'Odense', lat: 55.4038, lng: 10.4024, population: 180760 },
                { name: 'Aalborg', lat: 57.0488, lng: 9.9217, population: 119862 },
                { name: 'Esbjerg', lat: 55.4467, lng: 8.4514, population: 71618 }
            ],
            'Finland': [
                { name: 'Helsinki', lat: 60.1699, lng: 24.9384, population: 658457 },
                { name: 'Espoo', lat: 60.2055, lng: 24.6559, population: 292796 },
                { name: 'Tampere', lat: 61.4991, lng: 23.7871, population: 238245 },
                { name: 'Vantaa', lat: 60.2934, lng: 25.0378, population: 237843 },
                { name: 'Turku', lat: 60.4518, lng: 22.2666, population: 194244 }
            ],
            'Ireland': [
                { name: 'Dublin', lat: 53.3498, lng: -6.2603, population: 1173179 },
                { name: 'Cork', lat: 51.8985, lng: -8.4756, population: 210853 },
                { name: 'Limerick', lat: 52.6638, lng: -8.6267, population: 94192 },
                { name: 'Waterford', lat: 52.2593, lng: -7.1101, population: 53504 },
                { name: 'Galway', lat: 53.2707, lng: -9.0568, population: 79934 }
            ],
            'Greece': [
                { name: 'Athens', lat: 37.9838, lng: 23.7275, population: 3153355 },
                { name: 'Thessaloniki', lat: 40.6401, lng: 22.9444, population: 325182 },
                { name: 'Patras', lat: 38.2466, lng: 21.7346, population: 213984 },
                { name: 'Heraklion', lat: 35.3387, lng: 25.1442, population: 175136 },
                { name: 'Larissa', lat: 39.6390, lng: 22.4194, population: 144651 }
            ],
            'Croatia': [
                { name: 'Zagreb', lat: 45.8150, lng: 15.9819, population: 790017 },
                { name: 'Split', lat: 43.5081, lng: 16.4402, population: 178102 },
                { name: 'Rijeka', lat: 45.3271, lng: 14.4422, population: 128624 },
                { name: 'Osijek', lat: 45.5550, lng: 18.6955, population: 108048 },
                { name: 'Zadar', lat: 44.1194, lng: 15.2314, population: 75082 }
            ],
            'Romania': [
                { name: 'Bucharest', lat: 44.4268, lng: 26.1025, population: 1883425 },
                { name: 'Cluj-Napoca', lat: 46.7712, lng: 23.6236, population: 324576 },
                { name: 'Timișoara', lat: 45.7489, lng: 21.2087, population: 319279 },
                { name: 'Iași', lat: 47.1585, lng: 27.6014, population: 290422 },
                { name: 'Constanța', lat: 44.1598, lng: 28.6348, population: 283872 }
            ],
            'Bulgaria': [
                { name: 'Sofia', lat: 42.6977, lng: 23.3219, population: 1396551 },
                { name: 'Plovdiv', lat: 42.1354, lng: 24.7453, population: 346893 },
                { name: 'Varna', lat: 43.2141, lng: 27.9147, population: 334870 },
                { name: 'Burgas', lat: 42.5048, lng: 27.4626, population: 202694 },
                { name: 'Ruse', lat: 43.8564, lng: 25.9737, population: 142902 }
            ],
            'Serbia': [
                { name: 'Belgrade', lat: 44.7866, lng: 20.4489, population: 1397939 },
                { name: 'Novi Sad', lat: 45.2671, lng: 19.8335, population: 341625 },
                { name: 'Niš', lat: 43.3209, lng: 21.8954, population: 260237 },
                { name: 'Kragujevac', lat: 44.0165, lng: 20.9114, population: 180252 },
                { name: 'Novi Pazar', lat: 43.1434, lng: 20.5123, population: 100410 }
            ],
            'Slovenia': [
                { name: 'Ljubljana', lat: 46.0569, lng: 14.5058, population: 295504 },
                { name: 'Maribor', lat: 46.5547, lng: 15.6467, population: 112682 },
                { name: 'Celje', lat: 46.2311, lng: 15.2683, population: 49473 },
                { name: 'Kranj', lat: 46.2437, lng: 14.3557, population: 37941 }
            ],
            'Slovakia': [
                { name: 'Bratislava', lat: 48.1486, lng: 17.1077, population: 432864 },
                { name: 'Košice', lat: 48.7164, lng: 21.2611, population: 238593 },
                { name: 'Prešov', lat: 49.0014, lng: 21.2393, population: 88680 },
                { name: 'Žilina', lat: 49.2233, lng: 18.7400, population: 80386 }
            ],
            'Estonia': [
                { name: 'Tallinn', lat: 59.4370, lng: 24.7536, population: 434562 },
                { name: 'Tartu', lat: 58.3780, lng: 26.7290, population: 97124 },
                { name: 'Narva', lat: 59.3772, lng: 28.1903, population: 55249 },
                { name: 'Pärnu', lat: 58.3859, lng: 24.4971, population: 40244 }
            ],
            'Latvia': [
                { name: 'Riga', lat: 56.9496, lng: 24.1052, population: 633070 },
                { name: 'Daugavpils', lat: 55.8747, lng: 26.5384, population: 82604 },
                { name: 'Liepāja', lat: 56.5053, lng: 21.0101, population: 69028 },
                { name: 'Jelgava', lat: 56.6500, lng: 23.7294, population: 55972 }
            ],
            'Lithuania': [
                { name: 'Vilnius', lat: 54.6872, lng: 25.2797, population: 588412 },
                { name: 'Kaunas', lat: 54.8985, lng: 23.9036, population: 289380 },
                { name: 'Klaipėda', lat: 55.7033, lng: 21.1443, population: 154326 },
                { name: 'Šiauliai', lat: 55.9349, lng: 23.3143, population: 103676 }
            ],
            'Moldova': [
                { name: 'Chișinău', lat: 47.0105, lng: 28.8638, population: 685889 },
                { name: 'Tiraspol', lat: 46.8403, lng: 29.6433, population: 129000 },
                { name: 'Bălți', lat: 47.7615, lng: 27.9297, population: 102457 },
                { name: 'Bender', lat: 46.8317, lng: 29.4767, population: 91382 }
            ],
            'Luxembourg': [
                { name: 'Luxembourg City', lat: 49.6116, lng: 6.1319, population: 128514 },
                { name: 'Esch-sur-Alzette', lat: 49.4958, lng: 5.9803, population: 36625 },
                { name: 'Differdange', lat: 49.5247, lng: 5.8908, population: 27074 }
            ],
            'Malta': [
                { name: 'Valletta', lat: 35.8997, lng: 14.5147, population: 6444 },
                { name: 'Birkirkara', lat: 35.8972, lng: 14.4611, population: 24356 },
                { name: 'Sliema', lat: 35.9122, lng: 14.5019, population: 17062 }
            ],
            'Cyprus': [
                { name: 'Nicosia', lat: 35.1856, lng: 33.3823, population: 330000 },
                { name: 'Limassol', lat: 34.6851, lng: 33.0334, population: 183658 },
                { name: 'Larnaca', lat: 34.9823, lng: 33.6339, population: 84591 },
                { name: 'Paphos', lat: 34.7571, lng: 32.4089, population: 63600 }
            ],
            'Iceland': [
                { name: 'Reykjavik', lat: 64.1466, lng: -21.9426, population: 131136 },
                { name: 'Kopavogur', lat: 64.1125, lng: -21.9111, population: 36975 },
                { name: 'Hafnarfjordur', lat: 64.0671, lng: -21.9508, population: 29971 },
                { name: 'Akureyri', lat: 65.6835, lng: -18.0878, population: 18925 }
            ],
            'Montenegro': [
                { name: 'Podgorica', lat: 42.4304, lng: 19.2594, population: 236852 },
                { name: 'Nikšić', lat: 42.7731, lng: 18.9447, population: 72443 },
                { name: 'Bar', lat: 42.0953, lng: 19.0886, population: 17727 },
                { name: 'Budva', lat: 42.2864, lng: 18.8400, population: 13338 }
            ],
            'Albania': [
                { name: 'Tirana', lat: 41.3275, lng: 19.8187, population: 557422 },
                { name: 'Durrës', lat: 41.3146, lng: 19.4575, population: 175110 },
                { name: 'Vlorë', lat: 40.4686, lng: 19.4831, population: 130827 },
                { name: 'Shkodër', lat: 42.0682, lng: 19.5226, population: 135612 }
            ],
            'North Macedonia': [
                { name: 'Skopje', lat: 41.9973, lng: 21.4280, population: 544086 },
                { name: 'Bitola', lat: 41.0297, lng: 21.3347, population: 74550 },
                { name: 'Kumanovo', lat: 42.1322, lng: 21.7144, population: 76272 },
                { name: 'Prilep', lat: 41.3447, lng: 21.5542, population: 66246 }
            ],
            'Macedonia': [
                { name: 'Skopje', lat: 41.9973, lng: 21.4280, population: 544086 },
                { name: 'Bitola', lat: 41.0297, lng: 21.3347, population: 74550 },
                { name: 'Kumanovo', lat: 42.1322, lng: 21.7144, population: 76272 },
                { name: 'Prilep', lat: 41.3447, lng: 21.5542, population: 66246 }
            ],
            'Bosnia and Herzegovina': [
                { name: 'Sarajevo', lat: 43.8486, lng: 18.3564, population: 395133 },
                { name: 'Banja Luka', lat: 44.7666, lng: 17.1686, population: 185042 },
                { name: 'Tuzla', lat: 44.5386, lng: 18.6708, population: 110979 },
                { name: 'Zenica', lat: 44.2019, lng: 17.9061, population: 110663 }
            ],
            'Monaco': [
                { name: 'Monaco', lat: 43.7384, lng: 7.4246, population: 39242 }
            ],
            'San Marino': [
                { name: 'San Marino', lat: 43.9424, lng: 12.4578, population: 4641 }
            ],
            'Liechtenstein': [
                { name: 'Vaduz', lat: 47.1410, lng: 9.5209, population: 5696 }
            ],
            'Andorra': [
                { name: 'Andorra la Vella', lat: 42.5063, lng: 1.5218, population: 22886 }
            ],
            'Vatican City': [
                { name: 'Vatican City', lat: 41.9029, lng: 12.4534, population: 825 }
            ]
        };

        const cities = cityData[countryName] || [];
        
        // Determine number of cities based on country size/population
        let maxCities = 5; // Default
        if (cities.length > 0) {
            const totalPop = cities.reduce((sum, city) => sum + city.population, 0);
            if (totalPop > 10000000) maxCities = 8;      // Large countries
            else if (totalPop > 5000000) maxCities = 6;  // Medium countries
            else if (totalPop > 2000000) maxCities = 4;  // Smaller countries
            else maxCities = 3;                          // Very small countries
        }

        return cities.slice(0, maxCities).map(city => ({
            ...city,
            projected: null // Will be calculated when rendering
        }));
    }

    renderInfluencePoints() {
        if (this.influencePoints.length === 0) return;

        // Render influence points as glowing dots
        this.influencePoints.forEach((city, index) => {
            // Project city coordinates to canvas coordinates
            const projected = this.projection([city.lng, city.lat]);
            if (!projected) return;

            const [x, y] = projected;
            
            // Use fixed smaller size for all influence points
            const size = 0.2;
            
            // Draw outer glow
            this.context.beginPath();
            this.context.arc(x, y, size + 2, 0, 2 * Math.PI);
            this.context.fillStyle = 'rgba(255, 215, 0, 0.3)'; // Golden glow
            this.context.fill();
            
            // Draw main point
            this.context.beginPath();
            this.context.arc(x, y, size, 0, 2 * Math.PI);
            this.context.fillStyle = '#ffd700'; // Golden
            this.context.fill();
            
            // Draw border
            this.context.beginPath();
            this.context.arc(x, y, size, 0, 2 * Math.PI);
            this.context.strokeStyle = '#ffffff';
            this.context.lineWidth = 1;
            this.context.stroke();
            
            // Draw city name only when hovered
            if (this.hoveredCity && this.hoveredCity.name === city.name) {
                this.context.fillStyle = '#ffffff';
                this.context.font = '6px Arial';
                this.context.textAlign = 'center';
                this.context.fillText(city.name, x, y - 6);
            }
        });
    }

    hideLoadingScreen() {
        const loadingScreen = document.getElementById('loadingScreen');
        loadingScreen.style.opacity = '0';
        setTimeout(() => {
            loadingScreen.style.display = 'none';
            // Show the select prompt after loading screen disappears
            this.showSelectPrompt();
        }, 500);
    }

    showSelectPrompt() {
        const selectPrompt = document.getElementById('selectPrompt');
        if (selectPrompt) {
            // Make sure it's visible and reset classes
            selectPrompt.style.display = 'block';
            selectPrompt.classList.remove('fade-in', 'fade-out');
            
            // Trigger fade-in animation after a brief delay
            setTimeout(() => {
                selectPrompt.classList.add('fade-in');
            }, 100);
            
            // Start fade-out after 2 seconds
            setTimeout(() => {
                selectPrompt.classList.remove('fade-in');
                selectPrompt.classList.add('fade-out');
                
                // Remove from DOM after fade-out completes
                setTimeout(() => {
                    selectPrompt.style.display = 'none';
                }, 400); // Match fade-out transition duration
            }, 2000); // 2 seconds display time
        }
    }

    showError(message) {
        const loadingScreen = document.getElementById('loadingScreen');
        loadingScreen.innerHTML = `
            <div style="color: #ff6b6b; font-size: 1.2em; text-align: center;">
                <strong>Error</strong><br>
                ${message}<br><br>
                Please refresh the page to try again.
            </div>
        `;
    }

    startFPSCounter() {
        // Start the FPS animation loop
        this.animationFrameId = requestAnimationFrame(() => this.fpsLoop());
    }

    fpsLoop() {
        const currentTime = performance.now();
        
        // Calculate FPS
        this.frameCount++;
        const deltaTime = currentTime - this.lastFpsUpdate;
        
        if (deltaTime >= this.fpsUpdateInterval) {
            this.fpsCounter = Math.round((this.frameCount * 1000) / deltaTime);
            this.frameCount = 0;
            this.lastFpsUpdate = currentTime;
            
            // Update FPS display
            const fpsElement = document.getElementById('fpsCounter');
            if (fpsElement) {
                fpsElement.textContent = `FPS: ${this.fpsCounter}`;
            }
        }
        
        // Continue the loop
        this.animationFrameId = requestAnimationFrame(() => this.fpsLoop());
    }

    updateFPS() {
        // This method is called on each render to track rendering frames
        // The actual FPS calculation happens in fpsLoop()
    }
}

// Initialize the game when DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
    new EuropeanMapGame();
});

// Add topojson library for processing Natural Earth data
const script = document.createElement('script');
script.src = 'https://d3js.org/topojson.v3.min.js';
document.head.appendChild(script);