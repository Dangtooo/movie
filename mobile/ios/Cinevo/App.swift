import UIKit
import WebKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?

    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let window = UIWindow(frame: UIScreen.main.bounds)
        window.rootViewController = CinevoController()
        window.makeKeyAndVisible()
        self.window = window
        return true
    }
}

final class CinevoController: UIViewController, WKNavigationDelegate {
    private let home = URL(string: "https://cinevo.dangto1008.workers.dev/#/trang-chu")!
    private var web: WKWebView!

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.preferences.isElementFullscreenEnabled = true
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.allowsBackForwardNavigationGestures = true
        web.isOpaque = false
        web.backgroundColor = .black
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(web)
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            web.topAnchor.constraint(equalTo: safe.topAnchor),
            web.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
            web.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: safe.trailingAnchor)
        ])
        loadHome()
    }

    private func loadHome() { web.load(URLRequest(url: home)) }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let frame = action.targetFrame else { decisionHandler(.cancel); return }
        if !frame.isMainFrame { decisionHandler(.allow); return }
        guard let url = action.request.url, url.scheme == "https", url.host == home.host,
              url.user == nil, url.password == nil, (url.port ?? 443) == 443 else {
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    private func retry(_ error: Error? = nil) {
        if let error = error, (error as NSError).code == NSURLErrorCancelled { return }
        guard presentedViewController == nil else { return }
        let alert = UIAlertController(title: "Chưa kết nối được Cinevo",
                                      message: "Kiểm tra mạng rồi thử lại.", preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Thử lại", style: .default) { [weak self] _ in self?.loadHome() })
        present(alert, animated: true)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        retry(error)
    }
    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        retry(error)
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { loadHome() }
}
