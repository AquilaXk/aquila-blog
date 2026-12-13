import { CONFIG } from "../../site.config"
import CustomError from "../routes/Error"
import MetaConfig from "src/components/MetaConfig"

const NotFoundPage = () => {
  return (
    <>
      <MetaConfig
        {...{
          title: "페이지를 찾을 수 없습니다",
          description: CONFIG.blog.description,
          type: "website",
          url: CONFIG.link,
          robots: "noindex, follow",
          canonicalUrl: null,
        }}
      />
      <CustomError />
    </>
  )
}

export default NotFoundPage
