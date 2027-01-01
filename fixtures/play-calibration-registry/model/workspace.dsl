workspace "Shop Orders (Play: calibrated from Snowflake and App Insights exports)" {
  model {
    clerk = person "Clerk" {
      properties {
        "d.active" "08:00-18:00"
      }
    }
    shop = softwareSystem "Orders Platform" {
      ui = container "Orders UI" "Screen where the clerk starts an import and waits for it" "React"
      gw = container "Gateway" "Front door for the orders API" "Azure API Management" {
        properties {
          "d.telemetry.apim.api" "quotes-api"
        }
      }
      bff = container "Quote BFF" "Backend for the orders UI" ".NET" {
        properties {
          "d.telemetry.service" "quote-ui-bff"
        }
      }
      api = container "Orders API" "Starts the import; reports whether it is done" ".NET" {
        properties {
          "d.telemetry.service" "pricing-api"
        }
      }
      importRun = container "Import Run" "runs 5 to 10 minutes" "Stored procedure" {
        properties {
          "d.kind" "job"
          "d.schedule" "on demand"
          "d.telemetry.query_tag" "import-run"
        }
      }
      wh = container "Warehouse" "Order tables and the import stored procedure" "Snowflake" {
        properties {
          "d.telemetry.warehouse" "PRICING_WH"
        }
      }
    }
    clerk -> ui "starts an import"
    ui -> gw "Starts the import"
    gw -> bff "Starts the import"
    bff -> api "Starts the import"
    api -> wh "Reads prices"
    api -> importRun "CALL import_orders()"
    importRun -> wh "Loads orders"
    ui -> gw "Asks whether the import is done" {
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
