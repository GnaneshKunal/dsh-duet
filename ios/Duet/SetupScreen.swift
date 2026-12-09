import SwiftUI

/// Shown before the first connection, and when the page cannot be reached.
struct SetupScreen: View {
    @ObservedObject var model: AppModel
    @State private var address = ""
    @State private var invalid = false
    @State private var scanning = false

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            Spacer()
            Text("Duet").font(.largeTitle.bold())
            if let problem = model.problem {
                Text("Could not open Duet: \(problem)").foregroundStyle(.secondary)
            } else {
                Text("On your computer, open Duet, go to Phone access and choose \"Show code to scan\".")
                    .foregroundStyle(.secondary)
            }
            Button { scanning = true } label: {
                Label("Scan code", systemImage: "qrcode.viewfinder").frame(maxWidth: .infinity).padding(.vertical, 6)
            }
            .buttonStyle(.borderedProminent)

            Text("Or type the address").font(.footnote).foregroundStyle(.secondary).padding(.top, 8)
            TextField("my-mac.example.ts.net/duet", text: $address)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .keyboardType(.URL)
                .textFieldStyle(.roundedBorder)
                .onSubmit(connect)
            if invalid { Text("That does not look like a Duet address.").font(.footnote).foregroundStyle(.red) }
            HStack {
                Button("Connect", action: connect).buttonStyle(.bordered)
                if model.problem != nil { Button("Try again") { model.retry() }.buttonStyle(.bordered) }
            }
            Spacer()
            Spacer()
        }
        .padding(24)
        .onAppear { address = model.server?.absoluteString ?? "" }
        .sheet(isPresented: $scanning) {
            ScanScreen { code in
                scanning = false
                invalid = !model.connect(to: code)
            }
        }
    }

    private func connect() { invalid = !model.connect(to: address) }
}
