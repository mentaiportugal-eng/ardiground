#include "WiFi.h"

WiFiClass WiFi;

namespace {

struct ExampleNetwork {
  const char* ssid;  // empty for a hidden network
  int32_t rssi;
  int32_t channel;
  wifi_auth_mode_t auth;
};

// The Playground's example surroundings. Names say they're examples, so no one mistakes them
// for a real scan.
const ExampleNetwork kNetworks[] = {
    {"Example Home", -48, 6, WIFI_AUTH_WPA2_PSK},
    {"Example Office", -61, 1, WIFI_AUTH_WPA2_ENTERPRISE},
    {"Example Cafe Free WiFi", -67, 11, WIFI_AUTH_OPEN},
    {"Example Neighbour", -74, 6, WIFI_AUTH_WPA2_WPA3_PSK},
    {"", -79, 3, WIFI_AUTH_WPA2_PSK},
    {"Example Library", -83, 9, WIFI_AUTH_WPA2_PSK},
    {"Example Printer", -90, 11, WIFI_AUTH_OPEN},
};
constexpr uint8_t kCount = sizeof(kNetworks) / sizeof(kNetworks[0]);

}  // namespace

int16_t WiFiClass::scanNetworks(bool, bool showHidden, bool, uint32_t, uint8_t, const char*, const uint8_t*) {
  // A real scan visits every channel and takes a couple of seconds; so does this one.
  delay(1500);
  found_ = 0;
  for (uint8_t i = 0; i < kCount; i++) {
    if (!showHidden && kNetworks[i].ssid[0] == '\0') continue;
    order_[found_] = i;
    // Signal strength wanders a few dBm between scans, as it does in a room.
    rssi_[found_] = kNetworks[i].rssi + (int32_t)random(-3, 4);
    found_++;
  }
  return found_;
}

String WiFiClass::SSID(uint8_t index) const {
  return index < found_ ? String(kNetworks[order_[index]].ssid) : String();
}

int32_t WiFiClass::RSSI(uint8_t index) const { return index < found_ ? rssi_[index] : 0; }

int32_t WiFiClass::channel(uint8_t index) const {
  return index < found_ ? kNetworks[order_[index]].channel : 0;
}

wifi_encryption_t WiFiClass::encryptionType(uint8_t index) const {
  wifi_auth_mode_t auth = index < found_ ? kNetworks[order_[index]].auth : WIFI_AUTH_OPEN;
#if defined(ARDUINO_ARCH_ESP8266)
  switch (auth) {
    case WIFI_AUTH_OPEN: return ENC_TYPE_NONE;
    case WIFI_AUTH_WEP: return ENC_TYPE_WEP;
    case WIFI_AUTH_WPA_PSK: return ENC_TYPE_TKIP;
    case WIFI_AUTH_WPA2_PSK: return ENC_TYPE_CCMP;
    default: return ENC_TYPE_AUTO;
  }
#else
  return auth;
#endif
}
