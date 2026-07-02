const TARIFA = 0.04;
const LIMITE_KM = 170;
const LIMITE_DIARIO_KM = 340; // máximo 2 tramos de 170km al día
const VELOCIDAD_MEDIA = 90;
const KM_PAUSA = VELOCIDAD_MEDIA * 1;

let map;
let routesLibrary;
let placesLibrary;
let geocoder;
let polilineas = [];
let marcadores = [];
let seleccionando = null;

async function initMap() {
  const { Map } = await google.maps.importLibrary("maps");
  const { DirectionsService, DirectionsRenderer } = await google.maps.importLibrary("routes");
  const { Autocomplete } = await google.maps.importLibrary("places");
  const { Geocoder } = await google.maps.importLibrary("geocoding");

  map = new Map(document.getElementById('map'), {
    center: { lat: 40.4168, lng: -3.7038 },
    zoom: 6,
    disableDefaultUI: true,
    zoomControl: true,
  });

  geocoder = new Geocoder();

  window._directionsService = new DirectionsService();

  const origenAuto = new Autocomplete(
    document.getElementById('origen'),
    { componentRestrictions: { country: 'es' } }
  );
  const destinoAuto = new Autocomplete(
    document.getElementById('destino'),
    { componentRestrictions: { country: 'es' } }
  );

  map.addListener('click', (e) => {
    if (!seleccionando) return;
    geocoder.geocode({ location: e.latLng }, (results, status) => {
      if (status === 'OK' && results[0]) {
        const nombre = results[0].formatted_address;
        document.getElementById(seleccionando).value = nombre;
        seleccionando = null;
        document.querySelectorAll('.btn-mapa').forEach(b => b.classList.remove('activo'));
      }
    });
  });
}

document.getElementById('btn-origen-mapa').addEventListener('click', () => {
  seleccionando = 'origen';
  document.querySelectorAll('.btn-mapa').forEach(b => b.classList.remove('activo'));
  document.getElementById('btn-origen-mapa').classList.add('activo');
});

document.getElementById('btn-destino-mapa').addEventListener('click', () => {
  seleccionando = 'destino';
  document.querySelectorAll('.btn-mapa').forEach(b => b.classList.remove('activo'));
  document.getElementById('btn-destino-mapa').classList.add('activo');
});

document.getElementById('calcular-btn').addEventListener('click', async () => {
  const origen = document.getElementById('origen').value.trim();
  const destino = document.getElementById('destino').value.trim();

  if (!origen || !destino) {
    alert('Por favor introduce origen y destino.');
    return;
  }

  limpiarMapa();
  document.getElementById('resultado').classList.add('oculto');
  document.getElementById('calcular-btn').textContent = 'Calculando...';
  document.getElementById('calcular-btn').disabled = true;

  try {
    const ruta = await obtenerRuta(origen, destino);
    console.log('Ruta completa:', ruta);
    const polylinePoints = typeof ruta.overview_polyline === 'string' 
  ? ruta.overview_polyline 
  : ruta.overview_polyline?.points;
    if (!polylinePoints) {
      console.error('Estructura de ruta:', JSON.stringify(ruta, null, 2));
      throw new Error('No se encontró la polyline');
    }
    const puntos = decodificarPolyline(polylinePoints);
    const distanciaTotalKm = ruta.legs[0].distance.value / 1000;

    const tramos = dividirEnTramos(puntos, distanciaTotalKm);
    pintarTramos(tramos);
    mostrarResultados(tramos, distanciaTotalKm);

  } catch (err) {
    alert('No se pudo calcular la ruta. Revisa los lugares introducidos.');
    console.error(err);
  }

  document.getElementById('calcular-btn').textContent = 'Calcular ganancias';
  document.getElementById('calcular-btn').disabled = false;
});

function obtenerRuta(origen, destino) {
  return new Promise((resolve, reject) => {
    window._directionsService.route({
      origin: origen,
      destination: destino,
      travelMode: google.maps.TravelMode.DRIVING,
    }, (result, status) => {
      console.log('Status:', status);
      console.log('Result:', result);
      if (status === 'OK') resolve(result.routes[0]);
      else reject(new Error('Error de ruta: ' + status));
    });
  });
}

function decodificarPolyline(encoded) {
  const puntos = [];
  let index = 0, lat = 0, lng = 0;
  while (index < encoded.length) {
    let b, shift = 0, result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lat += (result & 1) ? ~(result >> 1) : (result >> 1);
    shift = 0; result = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    lng += (result & 1) ? ~(result >> 1) : (result >> 1);
    puntos.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return puntos;
}

function distanciaEntre(a, b) {
  const R = 6371;
  const dLat = (b.lat - a.lat) * Math.PI / 180;
  const dLng = (b.lng - a.lng) * Math.PI / 180;
  const x = Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) *
    Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));
}

function dividirEnTramos(puntos, distanciaTotalKm) {
  const distAcum = [0];
  for (let i = 1; i < puntos.length; i++) {
    distAcum.push(distAcum[i - 1] + distanciaEntre(puntos[i - 1], puntos[i]));
  }

  const tramos = [];
  let kmRecorrido = 0;
  let esBonificado = true;
  let kmLimiteActual = LIMITE_KM;
  let indiceInicio = 0;
  let kmBonificadosAcumulados = 0;

  while (indiceInicio < puntos.length - 1) {
    const kmObjetivo = kmRecorrido + kmLimiteActual;

    let indiceFin = puntos.length - 1;
    for (let i = indiceInicio + 1; i < puntos.length; i++) {
      if (distAcum[i] >= kmObjetivo) {
        indiceFin = i;
        break;
      }
    }

    const kmTramo = distAcum[indiceFin] - distAcum[indiceInicio];

    // Si es bonificado pero ya llegamos al límite diario, el resto va sin bonificar
    if (esBonificado && kmBonificadosAcumulados >= LIMITE_DIARIO_KM) {
      tramos.push({
        puntos: puntos.slice(indiceInicio),
        bonificado: false,
        km: distAcum[puntos.length - 1] - distAcum[indiceInicio],
      });
      break;
    }

    tramos.push({
      puntos: puntos.slice(indiceInicio, indiceFin + 1),
      bonificado: esBonificado,
      km: kmTramo,
    });

    if (esBonificado) kmBonificadosAcumulados += Math.min(kmTramo, LIMITE_KM);

    kmRecorrido = distAcum[indiceFin];
    indiceInicio = indiceFin;

    if (indiceFin === puntos.length - 1) break;

    esBonificado = !esBonificado;
    kmLimiteActual = esBonificado ? LIMITE_KM : KM_PAUSA;
  }

  return tramos;
}

function pintarTramos(tramos) {
  tramos.forEach((tramo, i) => {
    const color = tramo.bonificado ? '#1DB954' : '#e53935';
    const grosor = tramo.bonificado ? 6 : 4;
    const opacidad = tramo.bonificado ? 1 : 0.75;

    const linea = new google.maps.Polyline({
      path: tramo.puntos,
      geodesic: true,
      strokeColor: color,
      strokeOpacity: opacidad,
      strokeWeight: grosor,
      map,
    });
    polilineas.push(linea);

    if (i === 0) {
      ponerMarcador(tramo.puntos[0], 'A', '#1DB954');
    }

    if (!tramo.bonificado && i < tramos.length - 1) {
      ponerMarcador(tramo.puntos[0], '⏱', '#e53935');
    }

    if (tramo.bonificado && i > 0) {
      const num = tramos.slice(0, i).filter(t => t.bonificado).length + 1;
      ponerMarcador(tramo.puntos[0], String(num), '#1DB954');
    }
  });

  const ultimo = tramos[tramos.length - 1];
  ponerMarcador(ultimo.puntos[ultimo.puntos.length - 1], 'B', '#e53935');

  const bounds = new google.maps.LatLngBounds();
  tramos.forEach(t => t.puntos.forEach(p => bounds.extend(p)));
  map.fitBounds(bounds);
}

function ponerMarcador(coords, label, color) {
  const m = new google.maps.Marker({
    position: coords,
    map,
    label: { text: label, color: '#fff', fontSize: '11px', fontWeight: 'bold' },
    icon: {
      path: google.maps.SymbolPath.CIRCLE,
      scale: 12,
      fillColor: color,
      fillOpacity: 1,
      strokeColor: '#fff',
      strokeWeight: 2,
    },
  });
  marcadores.push(m);
}

function mostrarResultados(tramos, distanciaTotalKm) {
  const pasajeros = parseInt(document.getElementById('pasajeros').value);
  const horaInicioStr = document.getElementById('hora-inicio').value || '08:00';
  const [horaH, horaM] = horaInicioStr.split(':').map(Number);
  let horaActual = horaH + horaM / 60;

  const tramosBonificados = tramos.filter(t => t.bonificado);
  const tramosPausa = tramos.filter(t => !t.bonificado);

  const kmBonificadosPorTramo = tramosBonificados.map(() => LIMITE_KM);
  const totalKmBonificados = kmBonificadosPorTramo.reduce((a, b) => a + b, 0);

  const gananciaPorTrayectoPersona = LIMITE_KM * TARIFA;
  const gananciaTotalPersona = totalKmBonificados * TARIFA;
  const gananciaTotal = gananciaTotalPersona * pasajeros;

  let detalleHTML = '';
  let numBonificado = 1;
  let tramosRestantes = [...tramos];
  let segundoTramoFinalizado = false;

  for (let i = 0; i < tramosRestantes.length; i++) {
    const tramo = tramosRestantes[i];

    if (tramo.bonificado) {
      // Siempre mostramos 170 km exactos
      const horas = LIMITE_KM / VELOCIDAD_MEDIA;
      const inicio = formatHora(horaActual);
      horaActual += horas;
      const fin = formatHora(horaActual);
      const ganTramo = LIMITE_KM * TARIFA * pasajeros;

      detalleHTML += `
        <div class="tramo-item bonificado">
          <span class="tramo-num">Tramo ${numBonificado} ✅ · 170 km bonificados</span>
          <span>${inicio} → ${fin} · +${ganTramo.toFixed(2)} €</span>
        </div>`;

      if (numBonificado === 2) segundoTramoFinalizado = true;
      numBonificado++;

    } else {
      // Si ya terminamos el segundo tramo bonificado, juntamos todo el resto en una sola pausa
      if (segundoTramoFinalizado) {
        // Sumar km y tiempo de todos los tramos restantes
        let kmRestante = 0;
        let horasRestantes = 0;
        for (let j = i; j < tramosRestantes.length; j++) {
          kmRestante += tramosRestantes[j].km;
          horasRestantes += tramosRestantes[j].bonificado ? tramosRestantes[j].km / VELOCIDAD_MEDIA : tramosRestantes[j].km / VELOCIDAD_MEDIA;
        }

        const inicio = formatHora(horaActual);
        horaActual += horasRestantes;
        const fin = formatHora(horaActual);
        const duracionTexto = formatDuracion(horasRestantes);

        detalleHTML += `
          <div class="tramo-item pausa">
            <span class="tramo-num">🏁 Tramo final · ${kmRestante.toFixed(1)} km sin bonificar</span>
            <span>${inicio} → ${fin} · ${duracionTexto}</span>
          </div>`;
        break; // ya no hay más tramos que mostrar
      } else {
        // Pausa obligatoria de 1h entre tramos bonificados
        const inicio = formatHora(horaActual);
        horaActual += 1;
        const fin = formatHora(horaActual);

        detalleHTML += `
          <div class="tramo-item pausa">
            <span class="tramo-num">⏱ Pausa obligatoria · 1h</span>
            <span>${inicio} → ${fin}</span>
          </div>`;
      }
    }
  }

  document.getElementById('res-distancia-total').textContent = distanciaTotalKm.toFixed(1) + ' km';
  document.getElementById('res-tramos-bonificados').textContent = tramosBonificados.length + ' tramo(s) · ' + totalKmBonificados.toFixed(0) + ' km';
  document.getElementById('res-pausas').textContent = tramosPausa.length > 0 ? (tramosPausa.length - 1) + ' pausa(s) de 1h + tramo final' : '0';
  document.getElementById('res-por-trayecto-persona').textContent = gananciaPorTrayectoPersona.toFixed(2) + ' € / persona';
  document.getElementById('res-total-persona').textContent = gananciaTotalPersona.toFixed(2) + ' € / persona';
  document.getElementById('res-total').textContent = gananciaTotal.toFixed(2) + ' € (' + pasajeros + ' pasajeros)';
  document.getElementById('res-tramos-detalle').innerHTML = detalleHTML;

  document.getElementById('resultado').classList.remove('oculto');
}

function formatDuracion(horas) {
  const h = Math.floor(horas);
  const m = Math.round((horas - h) * 60);
  if (h === 0) return `${m} min`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}min`;
}
function formatHora(decimal) {
  const h = Math.floor(decimal) % 24;
  const m = Math.round((decimal - Math.floor(decimal)) * 60);
  return `${String(h).padStart(2, '0')}:${String(m === 60 ? 0 : m).padStart(2, '0')}`;
}

function limpiarMapa() {
  polilineas.forEach(p => p.setMap(null));
  marcadores.forEach(m => m.setMap(null));
  polilineas = [];
  marcadores = [];
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js');
  });
}