import { CONFIG } from "../../site.config"
import CustomError from "../routes/Error"
import MetaConfig from "src/components/MetaConfig"
import { useLanguage } from "src/libs/language"

const NotFoundPage = () => {
  const { language, t } = useLanguage()

  return (
    <>
      <MetaConfig
        title={t("error404Title")}
        description={CONFIG.blog.description}
        type="website"
        url={CONFIG.link}
        locale={language === "en" ? "en_US" : "ko_KR"}
        robots="noindex, follow"
        canonicalUrl={null}
      />
      <CustomError />
    </>
  )
}

export default NotFoundPage
