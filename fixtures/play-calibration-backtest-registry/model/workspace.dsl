workspace "Shop Quotes (Play: backtest of a calibrated design)" {
  model {
    clerk = person "Clerk"
    shop = softwareSystem "Quotes Platform" {
      web = container "Quote Web" "Front end for the clerk's quote screen" ".NET" {
        properties {
          "d.telemetry.service" "quote-web"
        }
      }
      auth = container "Auth Service" "Checks the clerk's session" ".NET" {
        properties {
          "d.telemetry.service" "auth-svc"
        }
      }
      pricing = container "Pricing Service" "Prices a quote" ".NET" {
        properties {
          "d.telemetry.service" "pricing-svc"
        }
      }
    }
    clerk -> web "asks for a quote"
    web -> auth "checks the session"
    web -> pricing "prices the quote"
  }
  views {
    systemContext shop { include * autolayout lr }
    container shop { include * autolayout lr }
  }
}
