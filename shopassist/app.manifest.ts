export default {
  ...{
  "id": "shopassist",
  "displayName": "ShopAssist",
  "aliases": [],
  "routing": {
    "domainSummary": "ShopAssist: bookings, services, staff/bays and opening hours for one salon or car garage",
    "canonicalIntents": [
      "show today's bookings",
      "book an appointment for a customer",
      "find a free slot",
      "cancel or reschedule a booking",
      "block a holiday or staff leave",
      "change services, prices or opening hours",
      "open home",
      "start a chat",
      "open a chat thread"
    ],
    "entityNouns": [
      "booking",
      "appointment",
      "service",
      "stylist",
      "bay",
      "customer",
      "chat thread"
    ],
    "negativeDisambiguators": []
  },
  "screens": {
    "defaultLandingScreen": "shop-bookings",
    "definitions": {
      "shop-bookings": {
        "show": {
          "route": "/shop"
        }
      },
      "shop-setup": {
        "show": {
          "route": "/shop/setup"
        }
      },
      "home": {
        "show": {
          "route": "/home"
        }
      },
      "chat": {
        "show": {
          "route": "/chat"
        }
      },
      "thread": {
        "show": {
          "route": "/chat/:threadId",
          "params": {
            "type": "object",
            "properties": {
              "threadId": {
                "type": "string",
                "minLength": 1
              }
            },
            "required": [
              "threadId"
            ]
          }
        }
      },
      "database": {
        "show": {
          "route": "/database"
        }
      },
      "extensions": {
        "show": {
          "route": "/extensions"
        }
      },
      "observability": {
        "show": {
          "route": "/observability"
        }
      },
      "agent": {
        "show": {
          "route": "/settings/agent"
        }
      },
      "settings": {
        "show": {
          "route": "/settings"
        }
      }
    }
  },
  "entities": {
    "thread": {
      "show": "thread"
    }
  },
  "suggestableCapabilities": [],
  "guide": "Open saved threads by ID. Leave the current view in place for background work."
},
  viewPolicy: { background: "keep", query: "reveal", create: "reveal", navigate: "open" } as const,
};
