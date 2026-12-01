// Wtyczki natywne zebrane w jeden plik (npm run bundle -> www/vendor/plugins.js).
// Apka jest w czystym JS bez bundlera, więc wtyczki wystawiamy przez window.SnowNative.
import { Capacitor, registerPlugin } from '@capacitor/core';
import { BleClient, textToDataView } from '@capacitor-community/bluetooth-le';
import { TextToSpeech } from '@capacitor-community/text-to-speech';

const BackgroundGeolocation = registerPlugin('BackgroundGeolocation');

// (testy w przeglądarce mogą podstawić własne window.SnowNative)
window.SnowNative = window.SnowNative || { Capacitor, BleClient, textToDataView, TextToSpeech, BackgroundGeolocation };
