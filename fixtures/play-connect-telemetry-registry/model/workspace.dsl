workspace "Shop Orders (Play: connect telemetry)" {
  model {
    clerk = person "Clerk" {
      properties {
        "d.active" "08:00-18:00"
      }
    }
    shop = softwareSystem "Orders Platform" {
      ui = container "Orders UI" "Screen where the clerk starts an import and waits for it" "React"
      quotesApi = container "Gateway" "Front door for the orders API" "Azure API Management"
      quoteUiBff = container "Quote BFF" "Backend for the orders UI" ".NET" {
        properties {
          "d.telemetry.service" "quote-ui-bff"
        }
      }
      pricingApi = container "Orders API" "Starts the import; reports whether it is done" ".NET" {
        properties {
          "d.telemetry.service" "pricing-api"
        }
      }
      importRun = container "Import Run" "runs 5 to 10 minutes" "Stored procedure" {
        properties {
          "d.kind" "job"
          "d.schedule" "on demand"
        }
      }
      pricingWh = container "Warehouse" "Order tables and the import stored procedure" "Snowflake" {
        properties {
          "d.telemetry.warehouse" "PRICING_WH"
        }
      }
    }
    clerk -> ui "starts an import"
    ui -> quotesApi "Starts the import"
    quotesApi -> quoteUiBff "Starts the import"
    quoteUiBff -> pricingApi "Starts the import"
    pricingApi -> pricingWh "Reads prices"
    pricingApi -> importRun "CALL import_orders()"
    importRun -> pricingWh "Loads orders"
    ui -> quotesApi "Asks whether the import is done" {
      properties {
        "d.notify" "poll"
        "d.poll.interval" "10"
      }
    }
  }
  views {
    systemContext shop { include * autolayout lr }
    container shop { include * autolayout lr }
  }
}
