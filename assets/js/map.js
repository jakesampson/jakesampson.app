(() => {
	const map = document.getElementById('map');
	const roadNetwork = document.getElementById('road-network');
	const reachableNetwork = document.getElementById('reachable-network');
	const originMarker = document.getElementById('map-origin');
	const distance = document.getElementById('map-distance');
	const distanceValue = document.getElementById('map-distance-value');
	const result = document.getElementById('map-result');
	const stations = [...map.querySelectorAll('.charging-station')];
	const svgNamespace = 'http://www.w3.org/2000/svg';
	// South East Queensland, stylised: 600 map units ≈ 430 km across.
	// Distances are schematic — tuned so Brisbane–Gold Coast reads
	// about 95 km and Brisbane–Gympie about 155 km — not survey km.
	const unitsPerKilometre = 1.4;
	const nodes = {
		kingaroy: { x: 150, y: 80 },
		gympie: { x: 360, y: 35 },
		noosa: { x: 475, y: 65 },
		maroochydore: { x: 470, y: 105 },
		caloundra: { x: 485, y: 135 },
		kilcoy: { x: 335, y: 140 },
		caboolture: { x: 440, y: 170 },
		esk: { x: 300, y: 195 },
		dalby: { x: 55, y: 185 },
		gatton: { x: 265, y: 245 },
		toowoomba: { x: 185, y: 245 },
		ipswich: { x: 390, y: 255 },
		brisbane: { x: 460, y: 230 },
		logan: { x: 505, y: 265 },
		boonah: { x: 365, y: 310 },
		beaudesert: { x: 450, y: 310 },
		goldCoast: { x: 560, y: 315 },
		coolangatta: { x: 575, y: 335 },
		warwick: { x: 205, y: 350 }
	};
	const edges = [];
	let origin;

	function addRoads(nodeIds, type = 'local') {
		for (let index = 0; index < nodeIds.length - 1; index++) {
			edges.push({
				from: nodeIds[index],
				to: nodeIds[index + 1],
				type
			});
		}
	}

	// Bruce Highway / M1 — Gympie to Coolangatta via Caboolture, Brisbane, Logan and the Gold Coast.
	addRoads(['gympie', 'caboolture', 'brisbane', 'logan', 'goldCoast', 'coolangatta'], 'highway');
	// Warrego Highway — Brisbane to Dalby via Ipswich, Gatton and Toowoomba.
	addRoads(['brisbane', 'ipswich', 'gatton', 'toowoomba', 'dalby'], 'highway');
	// Sunshine Coast — Caboolture to Noosa via Caloundra and Maroochydore.
	addRoads(['caboolture', 'caloundra', 'maroochydore', 'noosa'], 'regional');
	// D'Aguilar Highway / Bunya Highway — Caboolture to Gympie via Kilcoy and Kingaroy.
	addRoads(['caboolture', 'kilcoy', 'kingaroy', 'gympie'], 'regional');
	// Brisbane Valley Highway — Ipswich to Kilcoy via Esk, and Esk to Toowoomba.
	addRoads(['ipswich', 'esk', 'kilcoy'], 'regional');
	addRoads(['esk', 'toowoomba'], 'regional');
	// Cunningham Highway — Ipswich to Warwick.
	addRoads(['ipswich', 'warwick'], 'regional');
	// New England Highway — Toowoomba to Warwick.
	addRoads(['toowoomba', 'warwick'], 'regional');
	// Ipswich–Boonah–Beaudesert, and Mount Lindesay Highway — Brisbane to Warwick via Beaudesert.
	addRoads(['ipswich', 'boonah', 'beaudesert'], 'regional');
	addRoads(['brisbane', 'beaudesert', 'warwick'], 'regional');
	// Beaudesert Road — Logan to Beaudesert.
	addRoads(['logan', 'beaudesert'], 'regional');

	stations.forEach(station => {
		const node = nodes[station.dataset.node];
		if (!node) throw new Error(`Unknown road node for charging station: ${station.dataset.name}`);
		station.setAttribute('transform', `translate(${node.x} ${node.y})`);
	});

	// Roads are gentle curves, not straight chords between towns.
	// Each edge is a quadratic Bezier: the control point sits off the
	// straight chord, perpendicular to it, so the road bows to one side.
	// The bow is small and its direction comes from a low-frequency
	// field over the map, so roads in the same area bow the same way
	// instead of zig-zagging. Distances, snapping and the in-range
	// highlight all follow the curve, so the green overlay sits on
	// the road it describes.
	const curveSamples = 32;

	function bezierPoint(start, control, end, t) {
		const u = 1 - t;
		return {
			x: u * u * start.x + 2 * u * t * control.x + t * t * end.x,
			y: u * u * start.y + 2 * u * t * control.y + t * t * end.y
		};
	}

	function edgeCurve(edge) {
		if (edge.curve) return edge.curve;
		const start = nodes[edge.from];
		const end = nodes[edge.to];
		const dx = end.x - start.x;
		const dy = end.y - start.y;
		const straightLength = Math.hypot(dx, dy);
		const midX = (start.x + end.x) / 2;
		const midY = (start.y + end.y) / 2;
		// Peak bow, in map units: ~5% of the road's length, at least 2
		// so short hops still bend a little, at most 6. Kept small
		// on purpose — a bigger bow makes the roads leave each town
		// at a sharp angle and the map turns into loops.
		const bow = Math.min(6, Math.max(2, straightLength * 0.05));
		const field = Math.sin(midX * 0.012 + midY * 0.008);
		const sign = field >= 0 ? 1 : -1;
		// The curve's peak sits halfway between the chord and the
		// control point, so the control point is offset by twice the bow.
		const control = {
			x: midX + (-dy / straightLength) * sign * bow * 2,
			y: midY + (dx / straightLength) * sign * bow * 2
		};
		const points = [];
		let totalLength = 0;
		for (let i = 0; i <= curveSamples; i++) {
			const point = bezierPoint(start, control, end, i / curveSamples);
			if (i > 0) totalLength += Math.hypot(point.x - points[i - 1].x, point.y - points[i - 1].y);
			points.push({ ...point, length: totalLength });
		}
		edge.curve = { start, control, end, points, length: totalLength };
		return edge.curve;
	}

	function edgeLength(edge) {
		return edgeCurve(edge).length;
	}

	function edgePath(edge) {
		const { start, control, end } = edgeCurve(edge);
		return `M${start.x} ${start.y}Q${control.x} ${control.y} ${end.x} ${end.y}`;
	}

	// Point on a road, by fraction of its curved length (0 = start town, 1 = end town).
	function pointOnEdge(edge, fraction) {
		const { points, length } = edgeCurve(edge);
		const target = Math.max(0, Math.min(1, fraction)) * length;
		for (let i = 1; i < points.length; i++) {
			if (points[i].length >= target) {
				const prev = points[i - 1];
				const segment = points[i].length - prev.length || 1;
				const f = (target - prev.length) / segment;
				return { x: prev.x + (points[i].x - prev.x) * f, y: prev.y + (points[i].y - prev.y) * f };
			}
		}
		return points[points.length - 1];
	}

	// Path following the curve between two length-fractions, as a
	// polyline through the sampled points (close enough to the curve
	// that the in-range highlight sits on the road).
	function subPath(edge, fromFraction, toFraction) {
		const start = pointOnEdge(edge, fromFraction);
		const end = pointOnEdge(edge, toFraction);
		const { points, length } = edgeCurve(edge);
		let d = `M${start.x} ${start.y}`;
		points.forEach(point => {
			const fraction = point.length / length;
			if (fraction > fromFraction && fraction < toFraction) d += `L${point.x} ${point.y}`;
		});
		d += `L${end.x} ${end.y}`;
		return d;
	}

	function pathElement(className, d) {
		const path = document.createElementNS(svgNamespace, 'path');
		path.setAttribute('class', className);
		path.setAttribute('d', d);
		return path;
	}

	edges.forEach(edge => {
		const roadClass = ` is-${edge.type}`;
		const d = edgePath(edge);
		roadNetwork.append(
			pathElement(`road-segment${roadClass}`, d),
			pathElement(`road-line${roadClass}`, d)
		);
	});

	function snapToRoad(point) {
		let nearest;
		let nearestDistance = Infinity;

		edges.forEach((edge, index) => {
			const { points, length } = edgeCurve(edge);
			for (let i = 0; i < points.length - 1; i++) {
				const a = points[i];
				const b = points[i + 1];
				const dx = b.x - a.x;
				const dy = b.y - a.y;
				const segmentSquared = dx * dx + dy * dy || 1;
				const f = Math.max(0, Math.min(1,
					((point.x - a.x) * dx + (point.y - a.y) * dy) / segmentSquared
				));
				const snappedX = a.x + dx * f;
				const snappedY = a.y + dy * f;
				const squaredDistance = (point.x - snappedX) ** 2 + (point.y - snappedY) ** 2;

				if (squaredDistance < nearestDistance) {
					nearestDistance = squaredDistance;
					const fraction = (a.length + Math.hypot(snappedX - a.x, snappedY - a.y)) / length;
					nearest = { edgeIndex: index, fraction, x: snappedX, y: snappedY };
				}
			}
		});

		return nearest;
	}

	function getNetworkDistances(start) {
		const distances = Object.fromEntries(Object.keys(nodes).map(node => [node, Infinity]));
		const startEdge = edges[start.edgeIndex];
		const startLength = edgeLength(startEdge) / unitsPerKilometre;
		distances[startEdge.from] = startLength * start.fraction;
		distances[startEdge.to] = startLength * (1 - start.fraction);
		const pending = [
			{ node: startEdge.from, distance: distances[startEdge.from] },
			{ node: startEdge.to, distance: distances[startEdge.to] }
		];

		while (pending.length) {
			pending.sort((a, b) => b.distance - a.distance);
			const current = pending.pop();
			if (current.distance > distances[current.node]) continue;

			edges.forEach(edge => {
				let neighbor;
				if (edge.from === current.node) neighbor = edge.to;
				else if (edge.to === current.node) neighbor = edge.from;
				else return;

				const length = edgeLength(edge) / unitsPerKilometre;
				const nextDistance = current.distance + length;
				if (nextDistance < distances[neighbor]) {
					distances[neighbor] = nextDistance;
					pending.push({ node: neighbor, distance: nextDistance });
				}
			});
		}

		return distances;
	}

	function addReachableRoad(edge, node, fraction) {
		if (fraction <= 0) return;
		const fromFraction = node === edge.from ? 0 : 1 - fraction;
		const toFraction = node === edge.from ? fraction : 1;
		reachableNetwork.append(pathElement('road-reachable', subPath(edge, fromFraction, toFraction)));
	}

	function update() {
		const range = Number(distance.value) / 1000;
		const distances = getNetworkDistances(origin);
		const progress = (Number(distance.value) - Number(distance.min))
			/ (Number(distance.max) - Number(distance.min)) * 100;
		const rangeLabel = `${range} km`;
		distanceValue.value = rangeLabel;
		distance.setAttribute('aria-valuetext', `${rangeLabel} available`);
		distance.style.setProperty('--slider-progress', `${progress}%`);
		originMarker.setAttribute('transform', `translate(${origin.x} ${origin.y})`);
		reachableNetwork.replaceChildren();

		edges.forEach((edge, index) => {
			const length = edgeLength(edge);
			const lengthInKilometres = length / unitsPerKilometre;
			if (index === origin.edgeIndex) {
				const reachableFraction = range / lengthInKilometres;
				reachableNetwork.append(pathElement('road-reachable', subPath(edge,
					Math.max(0, origin.fraction - reachableFraction),
					Math.min(1, origin.fraction + reachableFraction))));
			}
			const fromFraction = Math.max(0, Math.min(1, (range - distances[edge.from]) / lengthInKilometres));
			const toFraction = Math.max(0, Math.min(1, (range - distances[edge.to]) / lengthInKilometres));
			addReachableRoad(edge, edge.from, fromFraction);
			if (fromFraction < 1) addReachableRoad(edge, edge.to, toFraction);
		});

		const reachableStations = stations.map(station => {
			const routeDistance = distances[station.dataset.node];
			const reachable = routeDistance <= range;
			station.classList.toggle('is-reachable', reachable);
			return {
				name: station.dataset.name,
				distance: routeDistance,
				reachable
			};
		}).filter(station => station.reachable)
			.sort((a, b) => a.distance - b.distance);

		result.replaceChildren();
		if (!reachableStations.length) {
			result.textContent = 'No charging stations in range. Increase your available range or choose another road.';
			return;
		}

		const summary = document.createElement('p');
		summary.className = 'map-result-count';
		summary.textContent = `${reachableStations.length} of ${stations.length} charging stations in range`;
		const list = document.createElement('ul');
		list.className = 'map-result-list';

		reachableStations.forEach(station => {
			const item = document.createElement('li');
			const name = document.createElement('span');
			const routeDistance = document.createElement('span');
			name.textContent = station.name;
			routeDistance.className = 'map-result-distance';
			routeDistance.textContent = `${(Math.round(station.distance * 10) / 10).toFixed(1)} km route`;
			item.append(name, routeDistance);
			list.append(item);
		});

		result.append(summary, list);
	}

	function setOrigin(point) {
		origin = snapToRoad(point);
		update();
	}

	map.addEventListener('click', event => {
		const point = map.createSVGPoint();
		point.x = event.clientX;
		point.y = event.clientY;
		const position = point.matrixTransform(map.getScreenCTM().inverse());
		setOrigin(position);
	});

	map.addEventListener('keydown', event => {
		const moves = {
			ArrowUp: [0, -10],
			ArrowDown: [0, 10],
			ArrowLeft: [-10, 0],
			ArrowRight: [10, 0]
		};
		const move = moves[event.key];
		if (!move) return;
		event.preventDefault();
		setOrigin({
			x: Math.max(0, Math.min(600, origin.x + move[0])),
			y: Math.max(0, Math.min(400, origin.y + move[1]))
		});
	});

	origin = snapToRoad({ x: 460, y: 230 });
	map.setAttribute('tabindex', '0');
	distance.disabled = false;
	distance.addEventListener('input', update);
	update();
})();
